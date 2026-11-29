use solana_program::{
    account_info::{next_account_info, AccountInfo},
    entrypoint,
    entrypoint::ProgramResult,
    msg,
    program::{invoke, invoke_signed},
    program_error::ProgramError,
    pubkey::Pubkey,
    rent::Rent,
    sysvar::Sysvar,
};
#[allow(deprecated)]
use solana_program::{system_instruction, system_program};
use spl_token_2022_interface::{
    extension::StateWithExtensions,
    instruction::transfer_checked,
    state::{Account, Mint},
};

entrypoint!(process_instruction);

const TAG: &[u8] = b"vault";
const STATE_SIZE: usize = 1 + 32 + 8;
const VERSION: u8 = if cfg!(feature = "v2") { 2 } else { 1 };

#[derive(Clone, Copy)]
struct State {
    version: u8,
    custody: Pubkey,
    shares: u64,
}

impl State {
    fn unpack(bytes: &[u8]) -> Result<Self, ProgramError> {
        let [version @ (1 | 2), rest @ ..] = bytes else {
            return Err(ProgramError::InvalidAccountData);
        };
        if rest.len() != STATE_SIZE - 1 {
            return Err(ProgramError::InvalidAccountData);
        }
        Ok(Self {
            version: *version,
            custody: Pubkey::new_from_array(rest[..32].try_into().unwrap()),
            shares: u64::from_le_bytes(rest[32..].try_into().unwrap()),
        })
    }

    fn pack(self, bytes: &mut [u8]) {
        bytes[0] = self.version;
        bytes[1..33].copy_from_slice(self.custody.as_ref());
        bytes[33..41].copy_from_slice(&self.shares.to_le_bytes());
    }
}

fn token_account(account: &AccountInfo, mint: &Pubkey, authority: &Pubkey) -> Result<Account, ProgramError> {
    if account.owner != &spl_token_2022_interface::id() {
        return Err(ProgramError::IncorrectProgramId);
    }
    let token = StateWithExtensions::<Account>::unpack(&account.try_borrow_data()?)?.base;
    if token.mint != *mint || token.owner != *authority {
        return Err(ProgramError::InvalidAccountData);
    }
    Ok(token)
}

fn credit_shares(version: u8, gross: u64, credit: u64, minimum: u64) -> Result<u64, ProgramError> {
    if credit == 0 || credit < minimum || credit > gross || (version == 1 && credit != gross) {
        return Err(ProgramError::Custom(1));
    }
    Ok(credit)
}

#[allow(deprecated)]
fn process_instruction(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (opcode, body) = data.split_first().ok_or(ProgramError::InvalidInstructionData)?;
    let accounts = &mut accounts.iter();
    let authority = next_account_info(accounts)?;
    let state_account = next_account_info(accounts)?;
    let mint = next_account_info(accounts)?;
    let custody = next_account_info(accounts)?;
    let user_token = next_account_info(accounts)?;
    let token_program = next_account_info(accounts)?;
    let system = next_account_info(accounts)?;
    if !authority.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if token_program.key != &spl_token_2022_interface::id() ||
        mint.owner != token_program.key || system.key != &system_program::id() {
        return Err(ProgramError::IncorrectProgramId);
    }
    let seeds = [TAG, authority.key.as_ref(), mint.key.as_ref()];
    let (address, bump) = Pubkey::find_program_address(&seeds, program_id);
    if address != *state_account.key || user_token.key == custody.key {
        return Err(ProgramError::InvalidArgument);
    }
    let bump = [bump];
    let signing_seeds = &[TAG, authority.key.as_ref(), mint.key.as_ref(), &bump];
    let vault_token = token_account(custody, mint.key, &address)?;
    let user_balance = token_account(user_token, mint.key, authority.key)?.amount;

    if *opcode == 0 && body.is_empty() {
        invoke_signed(
            &system_instruction::create_account(
                authority.key, state_account.key, Rent::get()?.minimum_balance(STATE_SIZE),
                STATE_SIZE as u64, program_id,
            ),
            &[authority.clone(), state_account.clone(), system.clone()],
            &[signing_seeds],
        )?;
        State { version: VERSION, custody: *custody.key, shares: 0 }.pack(&mut state_account.try_borrow_mut_data()?);
        return Ok(());
    }
    if state_account.owner != program_id {
        return Err(ProgramError::IncorrectProgramId);
    }
    let mut state = State::unpack(&state_account.try_borrow_data()?)?;
    if state.custody != *custody.key || state.shares > vault_token.amount || state.version > VERSION {
        return Err(ProgramError::InvalidAccountData);
    }
    if *opcode == 2 && body.is_empty() && VERSION == 2 && state.version == 1 {
        state.version = 2;
        state.pack(&mut state_account.try_borrow_mut_data()?);
        return Ok(());
    }
    if !matches!(*opcode, 1 | 3) || body.len() != 16 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let gross = u64::from_le_bytes(body[..8].try_into().unwrap());
    let minimum = u64::from_le_bytes(body[8..].try_into().unwrap());
    if gross == 0 || minimum == 0 || minimum > gross {
        return Err(ProgramError::InvalidInstructionData);
    }
    let decimals = StateWithExtensions::<Mint>::unpack(&mint.try_borrow_data()?)?.base.decimals;
    if *opcode == 1 {
        let transfer = transfer_checked(token_program.key, user_token.key, mint.key, custody.key, authority.key, &[], gross, decimals)?;
        invoke(&transfer, &[user_token.clone(), mint.clone(), custody.clone(), authority.clone(), token_program.clone()])?;
        let updated = token_account(custody, mint.key, &address)?.amount;
        let credit = updated.checked_sub(vault_token.amount).ok_or(ProgramError::ArithmeticOverflow)?;
        let shares = credit_shares(state.version, gross, credit, minimum).map_err(|error| {
            msg!("Deposit credit is below the vault policy");
            error
        })?;
        state.shares = state.shares.checked_add(shares).ok_or(ProgramError::ArithmeticOverflow)?;
    } else {
        state.shares = state.shares.checked_sub(gross).ok_or(ProgramError::InsufficientFunds)?;
        let transfer = transfer_checked(token_program.key, custody.key, mint.key, user_token.key, &address, &[], gross, decimals)?;
        invoke_signed(
            &transfer, &[custody.clone(), mint.clone(), user_token.clone(), state_account.clone(), token_program.clone()],
            &[signing_seeds],
        )?;
        let updated = token_account(user_token, mint.key, authority.key)?.amount;
        let credit = updated.checked_sub(user_balance).ok_or(ProgramError::ArithmeticOverflow)?;
        credit_shares(2, gross, credit, minimum)?;
    }
    state.pack(&mut state_account.try_borrow_mut_data()?);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn v2_records_net_credit_within_the_minimum() {
        assert_eq!(credit_shares(1, 100, 100, 95), Ok(100));
        assert!(credit_shares(1, 100, 95, 95).is_err());
        assert_eq!(credit_shares(2, 100, 95, 95), Ok(95));
        assert!(credit_shares(2, 100, 94, 95).is_err());
    }

    #[test]
    fn migration_keeps_custody_and_existing_shares() {
        let custody = Pubkey::new_unique();
        let mut bytes = [0; STATE_SIZE];
        let mut state = State { version: 1, custody, shares: 95 };
        state.pack(&mut bytes);
        state.version = 2;
        state.pack(&mut bytes);
        let migrated = State::unpack(&bytes).unwrap();
        assert_eq!((migrated.version, migrated.custody, migrated.shares), (2, custody, 95));
    }
}
