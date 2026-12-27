//! Synthetic SBF execution tests. Mainnet receipts are published separately.
use classic_launchpad_program::*;
use borsh::BorshDeserialize;
use litesvm::LiteSVM;
use solana_program::{clock::Clock, program_option::COption, program_pack::Pack, pubkey::Pubkey};
use solana_loader_v3_interface::state::UpgradeableLoaderState;
use solana_sdk::{account::Account, instruction::{AccountMeta, Instruction as TransactionInstruction}, signature::{Keypair, Signer}, transaction::Transaction};
use solana_sdk_ids::{bpf_loader_upgradeable, system_program};
use spl_token_2022::state::{Account as TokenAccount, Mint};
use std::path::Path;

struct TestChain { svm: LiteSVM, program: Pubkey, config: Pubkey, program_data: Pubkey, owner: Keypair }
fn writable(key: Pubkey) -> AccountMeta { AccountMeta::new(key, false) }
fn readonly(key: Pubkey) -> AccountMeta { AccountMeta::new_readonly(key, false) }
fn put(svm: &mut LiteSVM, key: Pubkey, owner: Pubkey, data: Vec<u8>, executable: bool) {
    svm.set_account(key, Account { lamports: svm.minimum_balance_for_rent_exemption(data.len()), data, owner, executable, ..Account::default() }).unwrap();
}
fn pda(program: Pubkey, seeds: &[&[u8]]) -> Pubkey { Pubkey::find_program_address(seeds, &program).0 }
impl TestChain {
    fn new() -> Self {
        let owner = Keypair::new(); let program = Pubkey::new_unique(); let mut svm = LiteSVM::new();
        svm.airdrop(&owner.pubkey(), 100_000_000_000).unwrap();
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../.tools");
        svm.add_program(spl_token_2022::ID, &std::fs::read(root.join("programs/spl_token_2022-v10.0.0.so")).unwrap()).unwrap();
        let program_data = pda(bpf_loader_upgradeable::ID, &[program.as_ref()]);
        let mut data = bincode::serialize(&UpgradeableLoaderState::ProgramData { slot: 0, upgrade_authority_address: Some(owner.pubkey()) }).unwrap();
        data.resize(UpgradeableLoaderState::size_of_programdata_metadata(), 0);
        data.extend(std::fs::read(root.join("launchpad-artifacts/classic_launchpad_program.so")).unwrap());
        put(&mut svm, program_data, bpf_loader_upgradeable::ID, data, false);
        put(&mut svm, program, bpf_loader_upgradeable::ID, bincode::serialize(&UpgradeableLoaderState::Program { programdata_address: program_data }).unwrap(), true);
        let mut clock = svm.get_sysvar::<Clock>(); clock.unix_timestamp = 1_000_000; svm.set_sysvar(&clock);
        Self { svm, program, config: pda(program, &[b"config"]), program_data, owner }
    }
    fn send(&mut self, signer: &Keypair, instruction: Instruction, rest: Vec<AccountMeta>, extra: &[&Keypair]) -> bool {
        self.svm.expire_blockhash();
        let mut accounts = vec![AccountMeta::new(signer.pubkey(), true), writable(self.config)]; accounts.extend(rest);
        let ix = TransactionInstruction { program_id: self.program, accounts, data: borsh::to_vec(&instruction).unwrap() };
        let mut signers = vec![signer]; signers.extend_from_slice(extra);
        let budget = TransactionInstruction { program_id: "ComputeBudget111111111111111111111111111111".parse().unwrap(), accounts: vec![], data: [vec![2], 500_000u32.to_le_bytes().to_vec()].concat() };
        let tx = Transaction::new_signed_with_payer(&[budget, ix], Some(&signer.pubkey()), &signers, self.svm.latest_blockhash());
        match self.svm.send_transaction(tx) { Ok(_) => true, Err(error) => { eprintln!("Runtime result: {:?}", error); false } }
    }
    fn initialize(&mut self) {
        let owner = self.owner.insecure_clone();
        assert!(self.send(&owner, Instruction::Initialize, vec![readonly(system_program::ID), readonly(self.program), readonly(self.program_data)], &[]));
    }
    fn config(&self) -> Config { Config::try_from_slice(&self.svm.get_account(&self.config).unwrap().data).unwrap() }
    fn pool(&self, mint: Pubkey) -> Pool { Pool::try_from_slice(&self.svm.get_account(&pda(self.program, &[b"pool", mint.as_ref()])).unwrap().data[..155]).unwrap() }
    fn position(&self, user: &Keypair) -> Position { Position::try_from_slice(&self.svm.get_account(&pda(self.program, &[b"lock", user.pubkey().as_ref()])).unwrap().data).unwrap() }
    fn fund(&mut self) -> Keypair { let user = Keypair::new(); self.svm.airdrop(&user.pubkey(), 20_000_000_000).unwrap(); user }
    fn lock(&mut self, user: &Keypair, instruction: Instruction) -> bool {
        self.send(user, instruction, vec![writable(pda(self.program, &[b"lock", user.pubkey().as_ref()])), readonly(system_program::ID)], &[])
    }
    fn launch(&mut self, user: &Keypair, mint: &Keypair) -> bool {
        let mut name = [0; 32]; name[..12].copy_from_slice(b"Genesis Dump"); let mut symbol = [0; 10]; symbol[..4].copy_from_slice(b"DUMP");
        let accounts = vec![writable(pda(self.program, &[b"pool", mint.pubkey().as_ref()])), AccountMeta::new(mint.pubkey(), true), writable(pda(self.program, &[b"tokens", mint.pubkey().as_ref()])), readonly(spl_token_2022::ID), readonly(system_program::ID), writable(self.owner.pubkey())];
        self.send(user, Instruction::Launch { name, symbol, art: 0, liquidity: 1_000_000_000 }, accounts, &[mint])
    }
    fn trade_accounts(&self, user: &Keypair, mint: Pubkey) -> Vec<AccountMeta> {
        vec![writable(pda(self.program, &[b"pool", mint.as_ref()])), writable(pda(self.program, &[b"tokens", mint.as_ref()])), writable(pda(self.program, &[b"holding", mint.as_ref(), user.pubkey().as_ref()])), readonly(mint), readonly(spl_token_2022::ID), readonly(system_program::ID), writable(self.owner.pubkey()), readonly(pda(self.program, &[b"migration-target"]))]
    }
    fn trade(&mut self, user: &Keypair, mint: Pubkey, buy: bool, amount: u64, minimum_out: u64) -> bool {
        let deadline = self.svm.get_sysvar::<Clock>().unix_timestamp + 60;
        let ix = if buy { Instruction::Buy { amount, minimum_out, deadline } } else { Instruction::Sell { amount, minimum_out, deadline } };
        self.send(user, ix, self.trade_accounts(user, mint), &[])
    }
    fn held(&self, user: &Keypair, mint: Pubkey) -> u64 {
        TokenAccount::unpack(&self.svm.get_account(&pda(self.program, &[b"holding", mint.as_ref(), user.pubkey().as_ref()])).unwrap().data).unwrap().amount
    }
}

#[test]
fn launch_trade_claim_and_mature_unlock_preserve_reserves() {
    let mut chain = TestChain::new(); chain.initialize(); let alice = chain.fund(); let bob = chain.fund(); let trader = chain.fund(); let mint = Keypair::new();
    assert!(chain.lock(&alice, Instruction::Lock { amount: 2_000_000_000 }));
    assert!(chain.launch(&trader, &mint));
    let token = Mint::unpack(&chain.svm.get_account(&mint.pubkey()).unwrap().data).unwrap();
    assert_eq!(token.supply, SUPPLY); assert_eq!(token.mint_authority, COption::None); assert_eq!(token.freeze_authority, COption::None);
    assert!(chain.lock(&bob, Instruction::Lock { amount: 1_000_000_000 }));
    assert!(!chain.lock(&bob, Instruction::Claim), "new locker has no historical rewards");
    assert!(chain.trade(&trader, mint.pubkey(), true, 200_000_000, 1));
    let held = chain.held(&trader, mint.pubkey()); assert!(held > 0);
    assert!(chain.trade(&trader, mint.pubkey(), false, held, 1));
    assert_eq!(chain.held(&trader, mint.pubkey()), 0);
    let pool = chain.pool(mint.pubkey()); assert_eq!(pool.token_reserve, SUPPLY); assert_eq!(pool.trades, 2);
    assert!(pool.native_reserve >= 1_000_000_000, "rounding preserves pool invariant");
    assert!(chain.lock(&alice, Instruction::Claim)); assert!(chain.lock(&bob, Instruction::Claim));
    assert!(chain.position(&alice).claimed >= LAUNCH_FEE / 2);
    assert!(chain.position(&bob).claimed > 0);
    assert!(chain.config().rewards_paid <= chain.config().locker_fees);
    assert!(!chain.lock(&alice, Instruction::Claim), "repeated claim cannot double pay");
    assert!(!chain.lock(&alice, Instruction::Unlock), "early withdrawal rejected");
    let mut clock = chain.svm.get_sysvar::<Clock>(); clock.unix_timestamp += LOCK_SECONDS; chain.svm.set_sysvar(&clock);
    assert!(chain.lock(&alice, Instruction::Unlock)); assert!(chain.lock(&bob, Instruction::Unlock));
    assert_eq!(chain.config().total_locked, 0);
    let config = chain.config(); let balance = chain.svm.get_balance(&chain.config).unwrap();
    assert!(balance >= chain.svm.minimum_balance_for_rent_exemption(104) + config.locker_fees - config.rewards_paid);
}

#[test]
fn slippage_expiry_and_wrong_accounts_rollback_everything() {
    let mut chain = TestChain::new(); chain.initialize(); let user = chain.fund(); let mint = Keypair::new(); assert!(chain.launch(&user, &mint));
    let before = chain.pool(mint.pubkey()); let config_before = chain.svm.get_account(&chain.config).unwrap();
    assert!(!chain.trade(&user, mint.pubkey(), true, 100_000_000, SUPPLY));
    assert_eq!(chain.pool(mint.pubkey()).native_reserve, before.native_reserve);
    assert_eq!(chain.svm.get_account(&chain.config).unwrap(), config_before);
    assert!(chain.svm.get_account(&pda(chain.program, &[b"holding", mint.pubkey().as_ref(), user.pubkey().as_ref()])).is_none());
    let accounts = chain.trade_accounts(&user, mint.pubkey());
    assert!(!chain.send(&user, Instruction::Buy { amount: 10_000_000, minimum_out: 1, deadline: 1 }, accounts, &[]));
    let mut accounts = chain.trade_accounts(&user, mint.pubkey()); accounts[6] = writable(user.pubkey());
    assert!(!chain.send(&user, Instruction::Buy { amount: 10_000_000, minimum_out: 1, deadline: 2_000_000 }, accounts, &[]));
    assert_eq!(chain.svm.get_account(&chain.config).unwrap(), config_before);
    assert!(chain.trade(&user, mint.pubkey(), true, 10_000_000, 1));
    assert!(!chain.trade(&user, mint.pubkey(), false, u64::MAX, 1));
}

#[test]
fn owner_checks_topups_and_zero_staker_fees() {
    let mut chain = TestChain::new(); let user = chain.fund();
    assert!(!chain.send(&user, Instruction::Initialize, vec![readonly(system_program::ID), readonly(chain.program), readonly(chain.program_data)], &[]));
    chain.initialize(); let mint = Keypair::new(); assert!(chain.launch(&user, &mint));
    assert_eq!(chain.config().locker_fees, 0); assert_eq!(chain.config().total_fees, LAUNCH_FEE);
    assert!(chain.lock(&user, Instruction::Lock { amount: 1_000_000_000 }));
    let thief = chain.fund();
    assert!(!chain.send(&thief, Instruction::Claim, vec![writable(pda(chain.program, &[b"lock", user.pubkey().as_ref()])), readonly(system_program::ID)], &[]));
    let original_unlock = chain.position(&user).unlock_at;
    let mut clock = chain.svm.get_sysvar::<Clock>(); clock.unix_timestamp += 30; chain.svm.set_sysvar(&clock);
    assert!(chain.lock(&user, Instruction::Lock { amount: 1 }));
    assert_eq!(chain.position(&user).unlock_at, original_unlock + 30);
    assert!(!chain.lock(&user, Instruction::Lock { amount: 0 }));
    assert!(!chain.launch(&user, &mint), "duplicate mint fails atomically");
}

#[test]
fn repeated_trading_cannot_spend_locker_principal_or_overclaim() {
    let mut chain = TestChain::new(); chain.initialize(); let locker = chain.fund(); let trader = chain.fund(); let mint = Keypair::new();
    assert!(chain.lock(&locker, Instruction::Lock { amount: 1_234_567_890 })); assert!(chain.launch(&trader, &mint));
    for _ in 0..12 {
        assert!(chain.trade(&trader, mint.pubkey(), true, 10_000_007, 1));
        let held = chain.held(&trader, mint.pubkey()); assert!(chain.trade(&trader, mint.pubkey(), false, held, 1));
        assert!(chain.lock(&locker, Instruction::Claim));
    }
    assert_eq!(chain.position(&locker).amount, 1_234_567_890);
    let config = chain.config(); assert!(config.rewards_paid <= config.locker_fees);
    assert!(chain.svm.get_balance(&chain.config).unwrap() >= chain.svm.minimum_balance_for_rent_exemption(104) + config.total_locked + config.locker_fees - config.rewards_paid);
    let pool = chain.pool(mint.pubkey()); assert_eq!(pool.token_reserve, SUPPLY); assert!(pool.native_reserve >= 1_000_000_000);
}

#[test]
fn reconstructed_curve_graduates_with_backed_reserves_and_preserves_old_pools() {
    let mut chain = TestChain::new(); chain.initialize(); let user = chain.fund();
    chain.svm.airdrop(&user.pubkey(), 200_000_000_000).unwrap();
    let mint = Keypair::new();
    let mut name = [0; 32]; name[..5].copy_from_slice(b"Curve");
    let mut symbol = [0; 10]; symbol[..3].copy_from_slice(b"CRV");
    let accounts = vec![writable(pda(chain.program, &[b"pool", mint.pubkey().as_ref()])), AccountMeta::new(mint.pubkey(), true), writable(pda(chain.program, &[b"tokens", mint.pubkey().as_ref()])), readonly(spl_token_2022::ID), readonly(system_program::ID), writable(chain.owner.pubkey())];
    assert!(chain.send(&user, Instruction::LaunchCurve { name, symbol, art: 1 }, accounts, &[&mint]));
    let pool = chain.pool(mint.pubkey()); assert_eq!(pool.native_reserve, 0); assert_eq!(pool.art, 129);
    assert!(chain.trade(&user, mint.pubkey(), true, 1_000_000_000, 1));
    let held = chain.held(&user, mint.pubkey());
    assert!(chain.trade(&user, mint.pubkey(), false, held, 1));
    assert_eq!(chain.pool(mint.pubkey()).token_reserve, SUPPLY);
    let before = chain.svm.get_balance(&user.pubkey()).unwrap();
    assert!(chain.trade(&user, mint.pubkey(), true, 150_000_000_000, 1));
    let pool = chain.pool(mint.pubkey());
    assert_eq!(pool.art, 65); assert_eq!(pool.token_reserve, GRADUATION_TOKENS);
    assert!(before - chain.svm.get_balance(&user.pubkey()).unwrap() < 100_000_000_000, "graduation consumes only the required SOLC");
    assert!(pool.native_reserve > 0);
    let held = chain.held(&user, mint.pubkey());
    assert!(chain.trade(&user, mint.pubkey(), false, held / 2, 1), "graduated market continues trading");
    assert!(chain.trade(&user, mint.pubkey(), true, 1_000_000_000, 1));
    assert_eq!(chain.pool(mint.pubkey()).art, 65, "graduation cannot revert to a virtual curve");
}

#[test]
fn creator_metadata_is_bound_to_its_mint_and_immutable() {
    let mut chain = TestChain::new(); chain.initialize(); let creator = chain.fund(); let stranger = chain.fund(); let mint = Keypair::new(); assert!(chain.launch(&creator, &mint));
    let metadata = pda(chain.program, &[b"metadata", mint.pubkey().as_ref()]);
    let accounts = vec![readonly(pda(chain.program, &[b"pool", mint.pubkey().as_ref()])), writable(metadata), readonly(system_program::ID)];
    let instruction = || Instruction::SetMetadata { image: [7;32], description: "Uploaded artwork".into(), website: "https://solanaclassic.io".into(), twitter: String::new(), telegram: String::new() };
    assert!(!chain.send(&stranger, instruction(), accounts.clone(), &[]));
    assert!(chain.svm.get_account(&metadata).is_none());
    assert!(chain.send(&creator, instruction(), accounts.clone(), &[]));
    let decoded = Metadata::try_from_slice(&chain.svm.get_account(&metadata).unwrap().data).unwrap();
    assert_eq!(decoded.mint, mint.pubkey()); assert_eq!(decoded.image, [7;32]);
    assert!(!chain.send(&creator, instruction(), accounts, &[]), "metadata cannot be replaced after launch");
}

#[test]
fn priced_launch_keeps_its_own_virtual_reserve_and_round_trips() {
    let mut chain = TestChain::new(); chain.initialize(); let user = chain.fund();
    let mint = Keypair::new();
    let mut name = [0; 32]; name[..6].copy_from_slice(b"Priced");
    let mut symbol = [0; 10]; symbol[..3].copy_from_slice(b"PRC");
    let virtual_native = 120_000_000_000_000_000;
    let accounts = vec![writable(pda(chain.program, &[b"pool", mint.pubkey().as_ref()])), AccountMeta::new(mint.pubkey(), true), writable(pda(chain.program, &[b"tokens", mint.pubkey().as_ref()])), readonly(spl_token_2022::ID), readonly(system_program::ID), writable(chain.owner.pubkey())];
    assert!(chain.send(&user, Instruction::LaunchPricedCurve { name, symbol, art: 0, virtual_native }, accounts, &[&mint]));
    let account = chain.svm.get_account(&pda(chain.program, &[b"pool", mint.pubkey().as_ref()])).unwrap();
    assert_eq!(account.data.len(), 163);
    assert_eq!(u64::from_le_bytes(account.data[155..163].try_into().unwrap()), virtual_native);
    let expected = classic_launchpad_program::quote_with_virtual(&chain.pool(mint.pubkey()), 1_000_000_000, true, virtual_native).unwrap();
    assert!(chain.trade(&user, mint.pubkey(), true, 1_000_000_000, expected.received));
    assert_eq!(chain.held(&user, mint.pubkey()), expected.received);
    assert!(chain.trade(&user, mint.pubkey(), false, expected.received, 1));
    assert_eq!(chain.pool(mint.pubkey()).token_reserve, SUPPLY);
    let account = chain.svm.get_account(&pda(chain.program, &[b"pool", mint.pubkey().as_ref()])).unwrap();
    assert_eq!(u64::from_le_bytes(account.data[155..163].try_into().unwrap()), virtual_native);
}

#[test]
fn live_migration_target_preserves_reserves_and_controls_graduation() {
    let mut chain = TestChain::new(); chain.initialize();
    let user = chain.fund(); let stranger = chain.fund(); let mint = Keypair::new();
    chain.svm.airdrop(&user.pubkey(), 200_000_000_000).unwrap();
    let mut name = [0; 32]; name[..7].copy_from_slice(b"Dynamic");
    let mut symbol = [0; 10]; symbol[..3].copy_from_slice(b"DYN");
    let accounts = vec![writable(pda(chain.program, &[b"pool", mint.pubkey().as_ref()])), AccountMeta::new(mint.pubkey(), true), writable(pda(chain.program, &[b"tokens", mint.pubkey().as_ref()])), readonly(spl_token_2022::ID), readonly(system_program::ID), writable(chain.owner.pubkey())];
    assert!(chain.send(&user, Instruction::LaunchCurve { name, symbol, art: 0 }, accounts, &[&mint]));
    assert!(chain.trade(&user, mint.pubkey(), true, 1_000_000_000, 1));
    let before = chain.pool(mint.pubkey());
    let target = pda(chain.program, &[b"migration-target"]);
    let target_accounts = vec![writable(target), readonly(system_program::ID)];
    let owner = chain.owner.insecure_clone();
    assert!(!chain.send(&stranger, Instruction::UpdateMigrationTarget { market_cap: 100_000_000_000, expires_at: 1_000_100 }, target_accounts.clone(), &[]));
    assert!(chain.send(&owner, Instruction::UpdateMigrationTarget { market_cap: 100_000_000_000, expires_at: 1_000_100 }, target_accounts.clone(), &[]));
    let after = chain.pool(mint.pubkey());
    assert_eq!(before.native_reserve, after.native_reserve);
    assert_eq!(before.token_reserve, after.token_reserve);
    let mut clock = chain.svm.get_sysvar::<Clock>(); clock.unix_timestamp = 1_000_101; chain.svm.set_sysvar(&clock);
    assert!(!chain.trade(&user, mint.pubkey(), true, 1_000_000, 1), "stale target must be refreshed before crossing");
    clock.unix_timestamp = 1_000_000; chain.svm.set_sysvar(&clock);
    assert!(chain.send(&owner, Instruction::UpdateMigrationTarget { market_cap: 100_000_000_000, expires_at: 1_000_100 }, target_accounts, &[]));
    let remaining = classic_launchpad_program::migration_remaining(&after, VIRTUAL_NATIVE, 100_000_000_000).unwrap();
    let expected = classic_launchpad_program::quote_with_target(&after, 150_000_000_000, true, VIRTUAL_NATIVE, remaining).unwrap();
    assert!(chain.trade(&user, mint.pubkey(), true, 150_000_000_000, expected.received));
    let pool = chain.pool(mint.pubkey());
    assert_eq!(pool.art & 64, 64);
    assert_eq!(pool.token_reserve, remaining);
    assert!(pool.token_reserve > GRADUATION_TOKENS, "live target replaces the fixed token threshold");
    assert!(chain.trade(&user, mint.pubkey(), false, 100_000, 1));
}
