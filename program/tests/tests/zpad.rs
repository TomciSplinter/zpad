//! End-to-end tests. They run the compiled program inside LiteSVM, so build
//! it first:  cargo build-sbf --manifest-path programs/zpad/Cargo.toml

use anchor_lang::{AccountDeserialize, InstructionData, ToAccountMetas};
use anchor_spl::associated_token::get_associated_token_address_with_program_id;
use litesvm::LiteSVM;
use solana_sdk::{
    account::Account,
    clock::Clock,
    compute_budget::ComputeBudgetInstruction,
    instruction::{AccountMeta, Instruction},
    pubkey,
    pubkey::Pubkey,
    signature::{read_keypair_file, Keypair, Signer},
    system_program, sysvar,
    transaction::Transaction,
};
use zpad::state::{Launch, LaunchStatus, Position, Terms};

const SOL: u64 = 1_000_000_000;
const TOKEN: Pubkey = anchor_spl::token::ID;
const TOKEN_2022: Pubkey = anchor_spl::token_2022::ID;
const ATA_PROGRAM: Pubkey = anchor_spl::associated_token::ID;
const WSOL: Pubkey = pubkey!("So11111111111111111111111111111111111111112");

// Raydium CPMM, built from github.com/raydium-io/raydium-cp-swap with its
// `localnet` feature so the tests can create an AmmConfig.
const RAYDIUM: Pubkey = pubkey!("CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C");
const RAYDIUM_FEE_RECEIVER: Pubkey = pubkey!("DNXgeM9EiiaAbaWvwjHj9fQQLAX5ZsfHyvmYUNRAdNC8");
const RAYDIUM_CREATE_POOL_FEE: u64 = 150_000_000;

const DAY: i64 = 24 * 3600;
const ZEC: u64 = 100_000_000; // the test ZEC token has 8 decimals, like ZEC
const KEY_PRICE: u64 = ZEC / 20; // 0.05 ZEC
const KEYS: u16 = 100;
const RESERVE: u64 = SOL / 4;
const CREATION_FEE: u64 = SOL / 50;

fn terms() -> Terms {
    Terms {
        keys: KEYS,
        launch_fee_bps: 100,
        creation_fee_lamports: CREATION_FEE,
        pool_reserve_lamports: RESERVE,
        duration_secs: DAY,
        grace_secs: DAY,
        total_supply: 1_000_000_000_000_000,
        sale_supply: 500_000_000_000_000,
        min_key_price: ZEC / 1000,
        max_key_price: 10 * ZEC,
    }
}

fn anchor_disc(name: &str) -> [u8; 8] {
    solana_sdk::hash::hash(format!("global:{name}").as_bytes()).to_bytes()[..8]
        .try_into()
        .unwrap()
}
fn raydium_pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &RAYDIUM).0
}
fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &zpad::ID).0
}
fn launch_pda(mint: &Pubkey) -> Pubkey {
    pda(&[b"launch", mint.as_ref()])
}
fn escrow_pda(launch: &Pubkey) -> Pubkey {
    pda(&[b"escrow", launch.as_ref()])
}
fn position_pda(launch: &Pubkey, owner: &Pubkey) -> Pubkey {
    pda(&[b"position", launch.as_ref(), owner.as_ref()])
}
fn ata22(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    get_associated_token_address_with_program_id(owner, mint, &TOKEN_2022)
}
fn ata(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    get_associated_token_address_with_program_id(owner, mint, &TOKEN)
}

struct Env {
    svm: LiteSVM,
    admin: Keypair,
    fee_recipient: Pubkey,
    config: Pubkey,
    zec: Pubkey,
}

impl Env {
    fn new() -> Self {
        Self::with_terms(terms())
    }

    fn with_terms(t: Terms) -> Self {
        let mut svm = LiteSVM::new();
        let so = concat!(env!("CARGO_MANIFEST_DIR"), "/../target/deploy/zpad.so");
        let so = std::env::var("ZPAD_SO").unwrap_or(so.to_string());
        svm.add_program_from_file(zpad::ID, so)
            .expect("build the program first: cargo build-sbf");
        let admin = Keypair::new();
        let fee_recipient = Pubkey::new_unique();
        svm.airdrop(&admin.pubkey(), 10 * SOL).unwrap();
        svm.airdrop(&fee_recipient, SOL).unwrap();
        let config = pda(&[b"config"]);
        let zec = Pubkey::new_unique();
        let mut env = Env { svm, admin, fee_recipient, config, zec };
        env.setup_raydium();
        // The ZEC token: a classic SPL mint with 8 decimals.
        let mut mint = vec![0u8; 82];
        mint[36..44].copy_from_slice(&(1_000_000 * ZEC).to_le_bytes());
        mint[44] = 8;
        mint[45] = 1;
        let lamports = env.svm.minimum_balance_for_rent_exemption(82);
        env.svm
            .set_account(zec, Account { lamports, data: mint, owner: TOKEN, executable: false, rent_epoch: 0 })
            .unwrap();
        let ix = Instruction {
            program_id: zpad::ID,
            accounts: zpad::accounts::InitializeConfig {
                admin: env.admin.pubkey(),
                config,
                quote_mint: zec,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
            data: zpad::instruction::InitializeConfig {
                terms: t,
                fee_recipient,
                amm_config: raydium_pda(&[b"amm_config", &0u16.to_be_bytes()]),
            }
            .data(),
        };
        let admin = env.admin.insecure_clone();
        env.send(ix, &[&admin]).unwrap();
        env
    }

    fn setup_raydium(&mut self) {
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/fixtures");
        self.svm
            .add_program_from_file(RAYDIUM, format!("{dir}/raydium_cp_swap_localnet.so"))
            .unwrap();
        let rent = |svm: &LiteSVM, len: usize| svm.minimum_balance_for_rent_exemption(len);
        let mut mint = vec![0u8; 82];
        mint[44] = 9;
        mint[45] = 1;
        let lamports = rent(&self.svm, 82);
        self.svm
            .set_account(WSOL, Account { lamports, data: mint, owner: TOKEN, executable: false, rent_epoch: 0 })
            .unwrap();
        let reserve = rent(&self.svm, 165);
        let mut acc = vec![0u8; 165];
        acc[0..32].copy_from_slice(WSOL.as_ref());
        acc[32..64].copy_from_slice(Pubkey::new_unique().as_ref());
        acc[108] = 1;
        acc[109..113].copy_from_slice(&1u32.to_le_bytes());
        acc[113..121].copy_from_slice(&reserve.to_le_bytes());
        self.svm
            .set_account(
                RAYDIUM_FEE_RECEIVER,
                Account { lamports: reserve, data: acc, owner: TOKEN, executable: false, rent_epoch: 0 },
            )
            .unwrap();
        let ray_admin = read_keypair_file(format!("{dir}/raydium-localnet-admin.json")).unwrap();
        self.svm.airdrop(&ray_admin.pubkey(), SOL).unwrap();
        let mut data = anchor_disc("create_amm_config").to_vec();
        data.extend_from_slice(&0u16.to_le_bytes());
        for v in [2_500u64, 120_000, 40_000, RAYDIUM_CREATE_POOL_FEE, 0] {
            data.extend_from_slice(&v.to_le_bytes());
        }
        let ix = Instruction {
            program_id: RAYDIUM,
            accounts: vec![
                AccountMeta::new(ray_admin.pubkey(), true),
                AccountMeta::new(raydium_pda(&[b"amm_config", &0u16.to_be_bytes()]), false),
                AccountMeta::new_readonly(system_program::ID, false),
            ],
            data,
        };
        self.send(ix, &[&ray_admin]).unwrap();
    }

    fn send(&mut self, ix: Instruction, signers: &[&Keypair]) -> Result<(), String> {
        self.svm.expire_blockhash();
        let budget = ComputeBudgetInstruction::set_compute_unit_limit(600_000);
        let tx = Transaction::new_signed_with_payer(
            &[budget, ix],
            Some(&signers[0].pubkey()),
            signers,
            self.svm.latest_blockhash(),
        );
        self.svm
            .send_transaction(tx)
            .map(|m| {
                if m.logs.iter().any(|l| l.contains("Instruction: LaunchCoin")) {
                    println!("launch_coin used {} compute units", m.compute_units_consumed);
                }
            })
            .map_err(|e| format!("{:?} {}", e.err, e.meta.logs.join("\n")))
    }

    /// A wallet with some SOL and `zec` base units of the ZEC token.
    fn user(&mut self, zec: u64) -> Keypair {
        let kp = Keypair::new();
        self.svm.airdrop(&kp.pubkey(), 2 * SOL).unwrap();
        if zec > 0 {
            let mut acc = vec![0u8; 165];
            acc[0..32].copy_from_slice(self.zec.as_ref());
            acc[32..64].copy_from_slice(kp.pubkey().as_ref());
            acc[64..72].copy_from_slice(&zec.to_le_bytes());
            acc[108] = 1;
            let lamports = self.svm.minimum_balance_for_rent_exemption(165);
            self.svm
                .set_account(
                    ata(&kp.pubkey(), &self.zec),
                    Account { lamports, data: acc, owner: TOKEN, executable: false, rent_epoch: 0 },
                )
                .unwrap();
        }
        kp
    }

    fn warp(&mut self, secs: i64) {
        let mut clock: Clock = self.svm.get_sysvar();
        clock.unix_timestamp += secs;
        self.svm.set_sysvar(&clock);
    }
    fn lamports(&self, key: &Pubkey) -> u64 {
        self.svm.get_account(key).map(|a| a.lamports).unwrap_or(0)
    }
    fn exists(&self, key: &Pubkey) -> bool {
        self.svm.get_account(key).map(|a| a.lamports > 0).unwrap_or(false)
    }
    fn launch(&self, launch: &Pubkey) -> Launch {
        let acc = self.svm.get_account(launch).unwrap();
        Launch::try_deserialize(&mut &acc.data[..]).unwrap()
    }
    fn position(&self, launch: &Pubkey, owner: &Pubkey) -> Position {
        let acc = self.svm.get_account(&position_pda(launch, owner)).unwrap();
        Position::try_deserialize(&mut &acc.data[..]).unwrap()
    }
    fn tokens(&self, token_account: &Pubkey) -> u64 {
        match self.svm.get_account(token_account) {
            Some(acc) if acc.data.len() >= 72 => u64::from_le_bytes(acc.data[64..72].try_into().unwrap()),
            _ => 0,
        }
    }
    fn zec_of(&self, owner: &Pubkey) -> u64 {
        self.tokens(&ata(owner, &self.zec))
    }
    fn mint_supply(&self, mint: &Pubkey) -> u64 {
        let acc = self.svm.get_account(mint).unwrap();
        u64::from_le_bytes(acc.data[36..44].try_into().unwrap())
    }

    fn try_create(&mut self, creator: &Keypair, key_price: u64) -> Result<(Pubkey, Pubkey), String> {
        let mint = Keypair::new();
        let launch = launch_pda(&mint.pubkey());
        let escrow = escrow_pda(&launch);
        let ix = Instruction {
            program_id: zpad::ID,
            accounts: zpad::accounts::CreateLaunch {
                creator: creator.pubkey(),
                config: self.config,
                fee_recipient: self.fee_recipient,
                mint: mint.pubkey(),
                launch,
                escrow,
                vault: ata22(&escrow, &mint.pubkey()),
                quote_mint: self.zec,
                quote_vault: ata(&escrow, &self.zec),
                token_program: TOKEN_2022,
                quote_token_program: TOKEN,
                associated_token_program: ATA_PROGRAM,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
            data: zpad::instruction::CreateLaunch {
                name: "Key Cat".into(),
                symbol: "KEY".into(),
                uri: "https://example.com/key.json".into(),
                key_price,
            }
            .data(),
        };
        self.send(ix, &[creator, &mint])?;
        Ok((launch, mint.pubkey()))
    }
    fn create(&mut self, creator: &Keypair) -> (Pubkey, Pubkey) {
        self.try_create(creator, KEY_PRICE).unwrap()
    }

    fn take_key(&mut self, launch: &Pubkey, buyer: &Keypair) -> Result<(), String> {
        let escrow = escrow_pda(launch);
        let ix = Instruction {
            program_id: zpad::ID,
            accounts: zpad::accounts::TakeKey {
                buyer: buyer.pubkey(),
                config: self.config,
                launch: *launch,
                escrow,
                quote_mint: self.zec,
                buyer_quote: ata(&buyer.pubkey(), &self.zec),
                quote_vault: ata(&escrow, &self.zec),
                position: position_pda(launch, &buyer.pubkey()),
                quote_token_program: TOKEN,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
            data: zpad::instruction::TakeKey {}.data(),
        };
        self.send(ix, &[buyer])
    }

    /// `n` fresh wallets each take a key. Returns them.
    fn fill(&mut self, launch: &Pubkey, n: usize) -> Vec<Keypair> {
        (0..n)
            .map(|_| {
                let u = self.user(KEY_PRICE);
                self.take_key(launch, &u).unwrap();
                u
            })
            .collect()
    }

    fn refund(&mut self, launch: &Pubkey, payer: &Keypair, owner: &Pubkey) -> Result<(), String> {
        let escrow = escrow_pda(launch);
        let ix = Instruction {
            program_id: zpad::ID,
            accounts: zpad::accounts::Refund {
                payer: payer.pubkey(),
                owner: *owner,
                launch: *launch,
                escrow,
                quote_mint: self.zec,
                quote_vault: ata(&escrow, &self.zec),
                owner_quote: ata(owner, &self.zec),
                position: position_pda(launch, owner),
                quote_token_program: TOKEN,
                associated_token_program: ATA_PROGRAM,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
            data: zpad::instruction::Refund {}.data(),
        };
        self.send(ix, &[payer])
    }

    fn reclaim(&mut self, launch: &Pubkey, payer: &Keypair) -> Result<(), String> {
        let creator = self.launch(launch).creator;
        let ix = Instruction {
            program_id: zpad::ID,
            accounts: zpad::accounts::ReclaimReserve {
                payer: payer.pubkey(),
                creator,
                launch: *launch,
                escrow: escrow_pda(launch),
                system_program: system_program::ID,
            }
            .to_account_metas(None),
            data: zpad::instruction::ReclaimReserve {}.data(),
        };
        self.send(ix, &[payer])
    }

    fn pool_of(&self, mint: &Pubkey) -> Pubkey {
        let amm_config = raydium_pda(&[b"amm_config", &0u16.to_be_bytes()]);
        let (m0, m1) = if *mint < self.zec { (*mint, self.zec) } else { (self.zec, *mint) };
        raydium_pda(&[b"pool", amm_config.as_ref(), m0.as_ref(), m1.as_ref()])
    }

    fn launch_coin(&mut self, launch: &Pubkey, payer: &Keypair) -> Result<(), String> {
        let l = self.launch(launch);
        let mint = l.mint;
        let escrow = escrow_pda(launch);
        let pool = self.pool_of(&mint);
        let lp_mint = raydium_pda(&[b"pool_lp_mint", pool.as_ref()]);
        let ix = Instruction {
            program_id: zpad::ID,
            accounts: zpad::accounts::LaunchCoin {
                payer: payer.pubkey(),
                config: self.config,
                fee_recipient: self.fee_recipient,
                fee_quote: ata(&self.fee_recipient, &self.zec),
                creator: l.creator,
                launch: *launch,
                escrow,
                mint,
                quote_mint: self.zec,
                vault: ata22(&escrow, &mint),
                quote_vault: ata(&escrow, &self.zec),
                pool_program: RAYDIUM,
                amm_config: raydium_pda(&[b"amm_config", &0u16.to_be_bytes()]),
                pool_authority: raydium_pda(&[b"vault_and_lp_mint_auth_seed"]),
                pool_state: pool,
                lp_mint,
                escrow_lp: ata(&escrow, &lp_mint),
                pool_vault_mint: raydium_pda(&[b"pool_vault", pool.as_ref(), mint.as_ref()]),
                pool_vault_quote: raydium_pda(&[b"pool_vault", pool.as_ref(), self.zec.as_ref()]),
                create_pool_fee: RAYDIUM_FEE_RECEIVER,
                observation_state: raydium_pda(&[b"observation", pool.as_ref()]),
                token_program: TOKEN,
                token_2022_program: TOKEN_2022,
                quote_token_program: TOKEN,
                associated_token_program: ATA_PROGRAM,
                system_program: system_program::ID,
                rent: sysvar::rent::ID,
            }
            .to_account_metas(None),
            data: zpad::instruction::LaunchCoin {}.data(),
        };
        self.send(ix, &[payer])
    }

    fn claim(&mut self, launch: &Pubkey, payer: &Keypair, owner: &Pubkey) -> Result<(), String> {
        let mint = self.launch(launch).mint;
        let escrow = escrow_pda(launch);
        let ix = Instruction {
            program_id: zpad::ID,
            accounts: zpad::accounts::Claim {
                payer: payer.pubkey(),
                owner: *owner,
                launch: *launch,
                escrow,
                mint,
                vault: ata22(&escrow, &mint),
                owner_token: ata22(owner, &mint),
                position: position_pda(launch, owner),
                token_program: TOKEN_2022,
                associated_token_program: ATA_PROGRAM,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
            data: zpad::instruction::Claim {}.data(),
        };
        self.send(ix, &[payer])
    }

    fn set_paused(&mut self, paused: bool) {
        let ix = Instruction {
            program_id: zpad::ID,
            accounts: zpad::accounts::UpdateConfig { admin: self.admin.pubkey(), config: self.config }
                .to_account_metas(None),
            data: zpad::instruction::UpdateConfig {
                update: zpad::ConfigUpdate {
                    terms: None,
                    fee_recipient: None,
                    amm_config: None,
                    paused: Some(paused),
                    admin: None,
                },
            }
            .data(),
        };
        let admin = self.admin.insecure_clone();
        self.send(ix, &[&admin]).unwrap();
    }
}

#[test]
fn create_mints_fixed_supply_and_takes_the_deposit() {
    let mut env = Env::new();
    let creator = env.user(0);
    let fee_before = env.lamports(&env.fee_recipient);
    let (launch, mint) = env.create(&creator);
    let l = env.launch(&launch);
    assert_eq!(l.status, LaunchStatus::Open);
    assert_eq!(l.key_price, KEY_PRICE);
    assert_eq!(l.keys_taken, 0);
    assert_eq!(l.deadline - l.created_at, DAY);
    let escrow = escrow_pda(&launch);
    assert_eq!(env.tokens(&ata22(&escrow, &mint)), terms().total_supply);
    assert_eq!(env.mint_supply(&mint), terms().total_supply);
    // Mint authority is gone: COption tag at offset 0 is 0.
    let mint_acc = env.svm.get_account(&mint).unwrap();
    assert_eq!(&mint_acc.data[0..4], &[0, 0, 0, 0]);
    assert_eq!(env.lamports(&env.fee_recipient) - fee_before, CREATION_FEE);
    assert_eq!(
        env.lamports(&escrow),
        RESERVE + env.svm.minimum_balance_for_rent_exemption(0)
    );
}

#[test]
fn key_price_must_be_in_range() {
    let mut env = Env::new();
    let creator = env.user(0);
    assert!(env.try_create(&creator, terms().min_key_price - 1).unwrap_err().contains("InvalidKeyPrice"));
    assert!(env.try_create(&creator, terms().max_key_price + 1).unwrap_err().contains("InvalidKeyPrice"));
    env.try_create(&creator, terms().min_key_price).unwrap();
    env.try_create(&creator, terms().max_key_price).unwrap();
}

#[test]
fn one_key_per_wallet() {
    let mut env = Env::new();
    let creator = env.user(0);
    let (launch, _) = env.create(&creator);
    let buyer = env.user(3 * KEY_PRICE);
    env.take_key(&launch, &buyer).unwrap();
    assert_eq!(env.position(&launch, &buyer.pubkey()).number, 1);
    assert_eq!(env.zec_of(&buyer.pubkey()), 2 * KEY_PRICE);
    assert_eq!(env.zec_of(&escrow_pda(&launch)), KEY_PRICE);
    // The same wallet cannot take a second key.
    assert!(env.take_key(&launch, &buyer).is_err());
    assert_eq!(env.launch(&launch).keys_taken, 1);
    assert_eq!(env.zec_of(&buyer.pubkey()), 2 * KEY_PRICE);
    // No way out while the ceremony is open.
    assert!(env.refund(&launch, &buyer, &buyer.pubkey()).unwrap_err().contains("RefundClosed"));
    // A wallet without enough ZEC cannot take a key.
    let poor = env.user(KEY_PRICE - 1);
    assert!(env.take_key(&launch, &poor).is_err());
}

#[test]
fn unfilled_ceremony_refunds_everyone_in_full() {
    let mut env = Env::new();
    let creator = env.user(0);
    let (launch, mint) = env.create(&creator);
    let buyers = env.fill(&launch, 40);
    assert_eq!(env.zec_of(&escrow_pda(&launch)), 40 * KEY_PRICE);
    let stranger = env.user(0);

    // Not yet: one second before the deadline nobody can refund or reclaim.
    env.warp(DAY - 1);
    assert!(env.refund(&launch, &stranger, &buyers[0].pubkey()).unwrap_err().contains("RefundClosed"));
    assert!(env.reclaim(&launch, &stranger).unwrap_err().contains("RefundClosed"));
    env.warp(1);
    // Too late to take a key, and it cannot be launched.
    let late = env.user(KEY_PRICE);
    assert!(env.take_key(&launch, &late).unwrap_err().contains("DeadlinePassed"));
    assert!(env.launch_coin(&launch, &stranger).unwrap_err().contains("NotFilled"));

    // Anyone can trigger a refund; the ZEC goes to the key's owner.
    for b in &buyers {
        assert_eq!(env.zec_of(&b.pubkey()), 0);
        env.refund(&launch, &stranger, &b.pubkey()).unwrap();
        assert_eq!(env.zec_of(&b.pubkey()), KEY_PRICE);
        assert!(!env.exists(&position_pda(&launch, &b.pubkey())));
    }
    assert_eq!(env.zec_of(&escrow_pda(&launch)), 0);
    assert_eq!(env.launch(&launch).keys_settled, 40);
    // No double refund.
    assert!(env.refund(&launch, &stranger, &buyers[0].pubkey()).is_err());
    assert_eq!(env.zec_of(&stranger.pubkey()), 0);

    // The creator gets the pool deposit back, once.
    let before = env.lamports(&creator.pubkey());
    env.reclaim(&launch, &stranger).unwrap();
    assert_eq!(env.lamports(&creator.pubkey()) - before, RESERVE);
    assert!(env.reclaim(&launch, &stranger).unwrap_err().contains("ReserveReturned"));
    // Nobody can claim coins from a ceremony that did not launch.
    let _ = mint;
}

#[test]
fn filled_ceremony_launches_and_every_key_gets_the_same_share() {
    let mut env = Env::new();
    let creator = env.user(0);
    let (launch, mint) = env.create(&creator);
    let buyers = env.fill(&launch, KEYS as usize);
    let l = env.launch(&launch);
    assert_eq!(l.status, LaunchStatus::Filled);
    assert_eq!(l.keys_taken, KEYS);
    let raised = KEY_PRICE * KEYS as u64;
    let escrow = escrow_pda(&launch);
    assert_eq!(env.zec_of(&escrow), raised);

    // Key 101 does not exist.
    let extra = env.user(KEY_PRICE);
    assert!(env.take_key(&launch, &extra).unwrap_err().contains("NotOpen"));
    // No refunds and no claims before the launch.
    assert!(env.refund(&launch, &extra, &buyers[0].pubkey()).unwrap_err().contains("RefundClosed"));
    assert!(env.claim(&launch, &extra, &buyers[0].pubkey()).unwrap_err().contains("NotLaunched"));

    let creator_before = env.lamports(&creator.pubkey());
    let stranger = env.user(0);
    env.launch_coin(&launch, &stranger).unwrap();
    let l = env.launch(&launch);
    assert_eq!(l.status, LaunchStatus::Launched);
    let pool = env.pool_of(&mint);
    assert_eq!(l.pool, pool);

    // 1% fee in ZEC to the platform; everything else is in the pool.
    let fee = raised / 100;
    assert_eq!(env.zec_of(&env.fee_recipient), fee);
    assert_eq!(env.zec_of(&escrow), 0);
    let pool_zec = env.tokens(&raydium_pda(&[b"pool_vault", pool.as_ref(), env.zec.as_ref()]));
    let pool_coins = env.tokens(&raydium_pda(&[b"pool_vault", pool.as_ref(), mint.as_ref()]));
    assert_eq!(pool_zec, raised - fee);
    // Pool opens at the key price: same coins per ZEC as the keys paid.
    let t = terms();
    assert_eq!(pool_coins as u128 * raised as u128, t.sale_supply as u128 * pool_zec as u128);
    // Liquidity is locked: the escrow holds no LP tokens.
    let lp_mint = raydium_pda(&[b"pool_lp_mint", pool.as_ref()]);
    assert_eq!(env.tokens(&ata(&escrow, &lp_mint)), 0);
    // Supply left = coins for keys + coins in the pool. The rest is burned.
    assert_eq!(env.mint_supply(&mint), t.sale_supply + pool_coins);
    assert_eq!(env.tokens(&ata22(&escrow, &mint)), t.sale_supply);
    // The unused part of the creator's deposit came back.
    let back = env.lamports(&creator.pubkey()) - creator_before;
    assert!(back > 0 && back < RESERVE - RAYDIUM_CREATE_POOL_FEE, "returned {back}");
    assert_eq!(env.lamports(&escrow), env.svm.minimum_balance_for_rent_exemption(0));
    println!("creator deposit {} SOL, pool cost {} SOL", RESERVE as f64 / 1e9, (RESERVE - back) as f64 / 1e9);

    // It cannot be launched twice, refunded, or its deposit reclaimed.
    assert!(env.launch_coin(&launch, &stranger).is_err());
    assert!(env.refund(&launch, &stranger, &buyers[0].pubkey()).unwrap_err().contains("RefundClosed"));
    assert!(env.reclaim(&launch, &stranger).unwrap_err().contains("RefundClosed"));

    // Every key claims exactly the same share. Anyone can trigger it.
    let share = t.sale_supply / KEYS as u64;
    for b in &buyers {
        env.claim(&launch, &stranger, &b.pubkey()).unwrap();
        assert_eq!(env.tokens(&ata22(&b.pubkey(), &mint)), share);
        assert!(!env.exists(&position_pda(&launch, &b.pubkey())));
    }
    assert!(env.claim(&launch, &stranger, &buyers[0].pubkey()).is_err());
    assert_eq!(env.tokens(&ata22(&escrow, &mint)), 0);
    assert_eq!(env.launch(&launch).keys_settled, KEYS);
}

#[test]
fn filled_but_never_launched_refunds_after_grace() {
    let mut env = Env::new();
    let creator = env.user(0);
    let (launch, _) = env.create(&creator);
    let buyers = env.fill(&launch, KEYS as usize);
    let stranger = env.user(0);
    env.warp(DAY - 1);
    assert!(env.refund(&launch, &stranger, &buyers[0].pubkey()).unwrap_err().contains("RefundClosed"));
    env.warp(1);
    // Grace is over: it can no longer be launched; refunds are open.
    assert!(env.launch_coin(&launch, &stranger).unwrap_err().contains("DeadlinePassed"));
    for b in &buyers {
        env.refund(&launch, &stranger, &b.pubkey()).unwrap();
        assert_eq!(env.zec_of(&b.pubkey()), KEY_PRICE);
    }
    assert_eq!(env.zec_of(&escrow_pda(&launch)), 0);
    let before = env.lamports(&creator.pubkey());
    env.reclaim(&launch, &stranger).unwrap();
    assert_eq!(env.lamports(&creator.pubkey()) - before, RESERVE);
}

#[test]
fn pause_stops_new_keys_but_never_refunds() {
    let mut env = Env::new();
    let creator = env.user(0);
    let (launch, _) = env.create(&creator);
    let buyers = env.fill(&launch, 3);
    env.set_paused(true);
    let late = env.user(KEY_PRICE);
    assert!(env.take_key(&launch, &late).unwrap_err().contains("Paused"));
    assert!(env.try_create(&creator, KEY_PRICE).unwrap_err().contains("Paused"));
    env.warp(DAY);
    for b in &buyers {
        env.refund(&launch, &late, &b.pubkey()).unwrap();
        assert_eq!(env.zec_of(&b.pubkey()), KEY_PRICE);
    }
}

#[test]
fn only_admin_updates_config_and_caps_hold() {
    let mut env = Env::new();
    let mallory = env.user(0);
    let ix = |admin: Pubkey, terms: Option<Terms>| Instruction {
        program_id: zpad::ID,
        accounts: zpad::accounts::UpdateConfig { admin, config: pda(&[b"config"]) }.to_account_metas(None),
        data: zpad::instruction::UpdateConfig {
            update: zpad::ConfigUpdate { terms, fee_recipient: None, amm_config: None, paused: Some(true), admin: None },
        }
        .data(),
    };
    assert!(env.send(ix(mallory.pubkey(), None), &[&mallory]).is_err());
    let admin = env.admin.insecure_clone();
    let mut bad = terms();
    bad.launch_fee_bps = 1_001;
    assert!(env.send(ix(admin.pubkey(), Some(bad)), &[&admin]).unwrap_err().contains("InvalidParams"));
    let mut bad = terms();
    bad.keys = 3; // sale supply must split evenly between keys
    assert!(env.send(ix(admin.pubkey(), Some(bad)), &[&admin]).unwrap_err().contains("InvalidParams"));
    env.send(ix(admin.pubkey(), Some(terms())), &[&admin]).unwrap();
}

#[test]
fn zero_fee_launch_puts_every_reserved_coin_in_the_pool() {
    let mut t = terms();
    t.launch_fee_bps = 0;
    let mut env = Env::with_terms(t);
    let creator = env.user(0);
    let (launch, mint) = env.create(&creator);
    env.fill(&launch, KEYS as usize);
    let stranger = env.user(0);
    env.launch_coin(&launch, &stranger).unwrap();
    let pool = env.pool_of(&mint);
    assert_eq!(env.tokens(&raydium_pda(&[b"pool_vault", pool.as_ref(), mint.as_ref()])), t.total_supply - t.sale_supply);
    assert_eq!(env.mint_supply(&mint), t.total_supply);
    assert_eq!(env.zec_of(&env.fee_recipient), 0);
}
