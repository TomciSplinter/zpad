//! zpad: the Ceremony launchpad.
//!
//! Every launch opens a fixed number of keys (100) at one price, paid in a
//! ZEC token. One key per wallet. If every key is taken before the deadline
//! (24 hours), the coin launches: the ZEC raised seeds a liquidity pool
//! whose LP tokens are burned, and every key holder claims the same share of
//! the coin. If not, every key holder gets their ZEC back in full.
//!
//! Rules the program enforces:
//! - A wallet can hold at most one key per ceremony (the key account's
//!   address is derived from the ceremony and the wallet).
//! - Nobody can exit while a ceremony is open. Refunds open only when it
//!   ran out of time, or filled but could not be launched in the grace window.
//! - Refunds are always the full key price. There is no refund fee.
//! - The coin's supply is minted once at creation and the mint authority is
//!   destroyed in the same instruction. Metadata is immutable.
//! - The pool program is pinned in code; the admin cannot redirect funds.
//! - Pausing stops new ceremonies and new keys only. Refunds, launches and
//!   claims can never be paused.

use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Token};
use anchor_spl::token_2022::spl_token_2022::instruction::AuthorityType;
use anchor_spl::token_2022::Token2022;
use anchor_spl::token_interface::{
    self, spl_pod::optional_keys::OptionalNonZeroPubkey, Burn, Mint, MintTo, SetAuthority,
    TokenAccount, TokenInterface, TokenMetadataInitialize, TokenMetadataUpdateAuthority,
    TransferChecked,
};

pub mod errors;
pub mod pool;
pub mod state;

use errors::PadError;
use state::*;

declare_id!("Dw4qKHmKvChfDSCKkK47JuKvL5NuSMoGsJrBzLRAdDRk");

#[program]
pub mod zpad {
    use super::*;

    /// One-time platform setup. Call this in the same transaction batch as
    /// the deploy: the first caller becomes admin. The ZEC token is fixed
    /// here and can never be changed.
    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        terms: Terms,
        fee_recipient: Pubkey,
        amm_config: Pubkey,
    ) -> Result<()> {
        require!(terms.is_valid(), PadError::InvalidParams);
        let config = &mut ctx.accounts.config;
        config.admin = ctx.accounts.admin.key();
        config.fee_recipient = fee_recipient;
        config.quote_mint = ctx.accounts.quote_mint.key();
        config.amm_config = amm_config;
        config.paused = false;
        config.terms = terms;
        config.bump = ctx.bumps.config;
        Ok(())
    }

    pub fn update_config(ctx: Context<UpdateConfig>, update: ConfigUpdate) -> Result<()> {
        let config = &mut ctx.accounts.config;
        if let Some(terms) = update.terms {
            require!(terms.is_valid(), PadError::InvalidParams);
            config.terms = terms;
        }
        if let Some(v) = update.fee_recipient {
            config.fee_recipient = v;
        }
        if let Some(v) = update.amm_config {
            config.amm_config = v;
        }
        if let Some(v) = update.paused {
            config.paused = v;
        }
        if let Some(v) = update.admin {
            config.admin = v;
        }
        Ok(())
    }

    /// Open a ceremony: create the coin, mint its whole supply into escrow,
    /// destroy the mint authority, and start the clock.
    pub fn create_launch(
        ctx: Context<CreateLaunch>,
        name: String,
        symbol: String,
        uri: String,
        key_price: u64,
    ) -> Result<()> {
        let config = &ctx.accounts.config;
        require!(!config.paused, PadError::Paused);
        require!(
            !name.is_empty()
                && name.len() <= MAX_NAME_LEN
                && !symbol.is_empty()
                && symbol.len() <= MAX_SYMBOL_LEN
                && uri.len() <= MAX_URI_LEN,
            PadError::InvalidMetadata
        );
        let terms = config.terms;
        require!(
            key_price >= terms.min_key_price && key_price <= terms.max_key_price,
            PadError::InvalidKeyPrice
        );
        let now = Clock::get()?.unix_timestamp;
        let mint_key = ctx.accounts.mint.key();
        let bump = [ctx.bumps.launch];
        let seeds: [&[u8]; 3] = [b"launch", mint_key.as_ref(), &bump];
        let signer: &[&[&[u8]]] = &[&seeds];

        let creator_ai = ctx.accounts.creator.to_account_info();
        let system_ai = ctx.accounts.system_program.to_account_info();

        pay_from(
            &system_ai,
            &creator_ai,
            ctx.accounts.fee_recipient.to_account_info(),
            terms.creation_fee_lamports,
        )?;
        // The escrow is a plain system account. It holds its own rent for
        // good, plus the creator's deposit for the pool's accounts.
        pay_from(
            &system_ai,
            &creator_ai,
            ctx.accounts.escrow.to_account_info(),
            Rent::get()?
                .minimum_balance(0)
                .saturating_sub(ctx.accounts.escrow.lamports())
                .checked_add(terms.pool_reserve_lamports)
                .ok_or(PadError::MathOverflow)?,
        )?;

        // The token program grows the mint account to hold the metadata, so
        // it needs the extra rent up front.
        // TLV header (4) + update authority (32) + mint (32) + three length
        // prefixes (12) + empty additional-metadata vec (4).
        let metadata_len = 84 + name.len() + symbol.len() + uri.len();
        let mint_ai = ctx.accounts.mint.to_account_info();
        let needed = Rent::get()?.minimum_balance(mint_ai.data_len() + metadata_len);
        pay_from(&system_ai, &creator_ai, mint_ai.clone(), needed.saturating_sub(mint_ai.lamports()))?;

        token_interface::token_metadata_initialize(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                TokenMetadataInitialize {
                    program_id: ctx.accounts.token_program.to_account_info(),
                    mint: mint_ai.clone(),
                    metadata: mint_ai.clone(),
                    mint_authority: ctx.accounts.launch.to_account_info(),
                    update_authority: ctx.accounts.launch.to_account_info(),
                },
                signer,
            ),
            name.clone(),
            symbol.clone(),
            uri,
        )?;
        // Make the metadata immutable.
        token_interface::token_metadata_update_authority(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                TokenMetadataUpdateAuthority {
                    program_id: ctx.accounts.token_program.to_account_info(),
                    metadata: mint_ai.clone(),
                    current_authority: ctx.accounts.launch.to_account_info(),
                    new_authority: ctx.accounts.launch.to_account_info(),
                },
                signer,
            ),
            OptionalNonZeroPubkey::default(),
        )?;
        token_interface::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: mint_ai.clone(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.launch.to_account_info(),
                },
                signer,
            ),
            terms.total_supply,
        )?;
        // The mint key is destroyed: no one can mint again.
        token_interface::set_authority(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                SetAuthority {
                    account_or_mint: mint_ai,
                    current_authority: ctx.accounts.launch.to_account_info(),
                },
                signer,
            ),
            AuthorityType::MintTokens,
            None,
        )?;

        let launch = &mut ctx.accounts.launch;
        launch.creator = ctx.accounts.creator.key();
        launch.mint = mint_key;
        launch.quote_mint = ctx.accounts.quote_mint.key();
        launch.status = LaunchStatus::Open;
        launch.terms = terms;
        launch.key_price = key_price;
        launch.created_at = now;
        launch.deadline = now
            .checked_add(terms.duration_secs)
            .ok_or(PadError::MathOverflow)?;
        launch.filled_at = 0;
        launch.keys_taken = 0;
        launch.keys_settled = 0;
        launch.reserve_returned = false;
        launch.pool = Pubkey::default();
        launch.bump = ctx.bumps.launch;
        launch.escrow_bump = ctx.bumps.escrow;

        emit!(LaunchCreated {
            launch: launch.key(),
            mint: mint_key,
            creator: launch.creator,
            name,
            symbol,
            key_price,
            keys: terms.keys,
            deadline: launch.deadline,
        });
        Ok(())
    }

    /// Take one key: pay the key price in ZEC into escrow.
    pub fn take_key(ctx: Context<TakeKey>) -> Result<()> {
        require!(!ctx.accounts.config.paused, PadError::Paused);
        let now = Clock::get()?.unix_timestamp;
        let launch = &ctx.accounts.launch;
        require!(launch.status == LaunchStatus::Open, PadError::NotOpen);
        require!(now < launch.deadline, PadError::DeadlinePassed);
        require!(launch.keys_taken < launch.terms.keys, PadError::NoKeysLeft);

        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.quote_token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.buyer_quote.to_account_info(),
                    mint: ctx.accounts.quote_mint.to_account_info(),
                    to: ctx.accounts.quote_vault.to_account_info(),
                    authority: ctx.accounts.buyer.to_account_info(),
                },
            ),
            launch.key_price,
            ctx.accounts.quote_mint.decimals,
        )?;

        let launch = &mut ctx.accounts.launch;
        launch.keys_taken += 1;
        let position = &mut ctx.accounts.position;
        position.owner = ctx.accounts.buyer.key();
        position.launch = launch.key();
        position.number = launch.keys_taken;
        position.bump = ctx.bumps.position;

        let filled = launch.keys_taken == launch.terms.keys;
        if filled {
            launch.status = LaunchStatus::Filled;
            launch.filled_at = now;
        }
        emit!(KeyTaken {
            launch: launch.key(),
            mint: launch.mint,
            owner: position.owner,
            number: position.number,
            key_price: launch.key_price,
            filled,
        });
        Ok(())
    }

    /// Return a key holder's ZEC in full. Open only when the ceremony did
    /// not fill in time, or filled but was not launched in the grace window.
    /// Anyone can pay to trigger it; the ZEC always goes to the key's owner.
    pub fn refund(ctx: Context<Refund>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let a = ctx.accounts;
        require!(a.launch.refund_open(now), PadError::RefundClosed);
        let launch_key = a.launch.key();
        let bump = [a.launch.escrow_bump];
        let seeds: [&[u8]; 3] = [b"escrow", launch_key.as_ref(), &bump];
        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                a.quote_token_program.to_account_info(),
                TransferChecked {
                    from: a.quote_vault.to_account_info(),
                    mint: a.quote_mint.to_account_info(),
                    to: a.owner_quote.to_account_info(),
                    authority: a.escrow.to_account_info(),
                },
                &[&seeds],
            ),
            a.launch.key_price,
            a.quote_mint.decimals,
        )?;
        a.launch.keys_settled += 1;
        emit!(Refunded {
            launch: launch_key,
            mint: a.launch.mint,
            owner: a.position.owner,
            number: a.position.number,
            amount: a.launch.key_price,
        });
        Ok(())
    }

    /// Give the creator's pool deposit back after a ceremony that did not
    /// launch. Anyone can trigger it; the SOL always goes to the creator.
    pub fn reclaim_reserve(ctx: Context<ReclaimReserve>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let a = ctx.accounts;
        require!(a.launch.refund_open(now), PadError::RefundClosed);
        require!(!a.launch.reserve_returned, PadError::ReserveReturned);
        let launch_key = a.launch.key();
        let bump = [a.launch.escrow_bump];
        let seeds: [&[u8]; 3] = [b"escrow", launch_key.as_ref(), &bump];
        let amount = a
            .escrow
            .lamports()
            .saturating_sub(Rent::get()?.minimum_balance(0));
        pay_from_escrow(&a.system_program, &a.escrow, &a.creator, &seeds, amount)?;
        a.launch.reserve_returned = true;
        Ok(())
    }

    /// Launch a filled ceremony: seed a Raydium pool with the ZEC raised and
    /// the reserved coins at the key price, then burn the LP tokens so the
    /// liquidity is locked for good. Anyone can call this.
    pub fn launch_coin(ctx: Context<LaunchCoin>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let a = ctx.accounts;
        require!(a.launch.status == LaunchStatus::Filled, PadError::NotFilled);
        require!(!a.launch.refund_open(now), PadError::DeadlinePassed);

        // Token order is fixed by Raydium: the smaller mint address is token 0.
        let mint_key = a.mint.key();
        let quote_key = a.quote_mint.key();
        let mint_is_0 = mint_key < quote_key;
        let (mint_0, mint_1) = if mint_is_0 {
            (mint_key, quote_key)
        } else {
            (quote_key, mint_key)
        };
        // Only the canonical pool address for this pair is accepted.
        let (expected_pool, _) = Pubkey::find_program_address(
            &[
                pool::POOL_SEED,
                a.amm_config.key().as_ref(),
                mint_0.as_ref(),
                mint_1.as_ref(),
            ],
            &a.pool_program.key(),
        );
        require_keys_eq!(a.pool_state.key(), expected_pool, PadError::InvalidPoolAccount);

        let terms = a.launch.terms;
        let raised = a
            .launch
            .key_price
            .checked_mul(terms.keys as u64)
            .ok_or(PadError::MathOverflow)?;
        let fee = (raised as u128 * terms.launch_fee_bps as u128 / 10_000) as u64;
        let pool_quote = raised - fee;
        // Seed the pool at the key price: the same coins-per-ZEC the key
        // holders paid. Reserved coins the pool does not need are burned.
        let reserved = terms.total_supply - terms.sale_supply;
        let pool_tokens = (terms.sale_supply as u128 * pool_quote as u128 / raised as u128)
            .min(reserved as u128) as u64;
        require!(pool_tokens > 0 && pool_quote > 0, PadError::InvalidParams);
        let burned = reserved - pool_tokens;

        let launch_key = a.launch.key();
        let bump = [a.launch.escrow_bump];
        let seeds: [&[u8]; 3] = [b"escrow", launch_key.as_ref(), &bump];
        let signer: &[&[&[u8]]] = &[&seeds];

        let quote_program_ai = a.quote_token_program.to_account_info();
        if fee > 0 {
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    quote_program_ai.clone(),
                    TransferChecked {
                        from: a.quote_vault.to_account_info(),
                        mint: a.quote_mint.to_account_info(),
                        to: a.fee_quote.to_account_info(),
                        authority: a.escrow.to_account_info(),
                    },
                    signer,
                ),
                fee,
                a.quote_mint.decimals,
            )?;
        }

        let vault_ai = a.vault.to_account_info();
        let mint_ai = a.mint.to_account_info();
        let quote_mint_ai = a.quote_mint.to_account_info();
        let quote_vault_ai = a.quote_vault.to_account_info();
        let token_2022_ai = a.token_2022_program.to_account_info();
        let token_ai = a.token_program.to_account_info();
        let pool_vault_mint_ai = a.pool_vault_mint.to_account_info();
        let pool_vault_quote_ai = a.pool_vault_quote.to_account_info();
        let (amount_0, amount_1) = if mint_is_0 {
            (pool_tokens, pool_quote)
        } else {
            (pool_quote, pool_tokens)
        };
        macro_rules! ordered {
            ($for_mint:expr, $for_quote:expr) => {
                if mint_is_0 {
                    ($for_mint, $for_quote)
                } else {
                    ($for_quote, $for_mint)
                }
            };
        }
        let (token_0_mint, token_1_mint) = ordered!(&mint_ai, &quote_mint_ai);
        let (creator_token_0, creator_token_1) = ordered!(&vault_ai, &quote_vault_ai);
        let (token_0_vault, token_1_vault) = ordered!(&pool_vault_mint_ai, &pool_vault_quote_ai);
        let (token_0_program, token_1_program) = ordered!(&token_2022_ai, &quote_program_ai);
        pool::initialize_pool(
            pool::InitializePool {
                pool_program: &a.pool_program.to_account_info(),
                creator: &a.escrow.to_account_info(),
                amm_config: &a.amm_config.to_account_info(),
                authority: &a.pool_authority.to_account_info(),
                pool_state: &a.pool_state.to_account_info(),
                token_0_mint,
                token_1_mint,
                lp_mint: &a.lp_mint.to_account_info(),
                creator_token_0,
                creator_token_1,
                creator_lp_token: &a.escrow_lp.to_account_info(),
                token_0_vault,
                token_1_vault,
                create_pool_fee: &a.create_pool_fee.to_account_info(),
                observation_state: &a.observation_state.to_account_info(),
                token_program: &token_ai,
                token_0_program,
                token_1_program,
                associated_token_program: &a.associated_token_program.to_account_info(),
                system_program: &a.system_program.to_account_info(),
                rent: &a.rent.to_account_info(),
            },
            amount_0,
            amount_1,
            signer,
        )?;

        // Burn every LP token: the liquidity is locked for good.
        let lp_burned =
            pool::token_amount(&a.escrow_lp.to_account_info()).ok_or(PadError::InvalidPoolAccount)?;
        token::burn(
            CpiContext::new_with_signer(
                token_ai,
                token::Burn {
                    mint: a.lp_mint.to_account_info(),
                    from: a.escrow_lp.to_account_info(),
                    authority: a.escrow.to_account_info(),
                },
                signer,
            ),
            lp_burned,
        )?;
        if burned > 0 {
            token_interface::burn(
                CpiContext::new_with_signer(
                    token_2022_ai,
                    Burn {
                        mint: mint_ai,
                        from: vault_ai,
                        authority: a.escrow.to_account_info(),
                    },
                    signer,
                ),
                burned,
            )?;
        }

        // Whatever the pool did not use of the creator's SOL deposit goes
        // back to the creator. The escrow keeps only its own rent.
        let leftover = a
            .escrow
            .lamports()
            .saturating_sub(Rent::get()?.minimum_balance(0));
        pay_from_escrow(&a.system_program, &a.escrow, &a.creator, &seeds, leftover)?;

        let launch = &mut a.launch;
        launch.status = LaunchStatus::Launched;
        launch.reserve_returned = true;
        launch.pool = expected_pool;
        emit!(Launched {
            launch: launch_key,
            mint: mint_key,
            pool: expected_pool,
            pool_quote,
            pool_tokens,
            tokens_burned: burned,
            lp_burned,
            fee,
        });
        Ok(())
    }

    /// Deliver a key holder's coins after launch: every key gets the same
    /// share. Anyone can pay to trigger it; coins always go to the key's owner.
    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let a = ctx.accounts;
        require!(a.launch.status == LaunchStatus::Launched, PadError::NotLaunched);
        let amount = a.launch.terms.tokens_per_key();
        let launch_key = a.launch.key();
        let bump = [a.launch.escrow_bump];
        let seeds: [&[u8]; 3] = [b"escrow", launch_key.as_ref(), &bump];
        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                a.token_program.to_account_info(),
                TransferChecked {
                    from: a.vault.to_account_info(),
                    mint: a.mint.to_account_info(),
                    to: a.owner_token.to_account_info(),
                    authority: a.escrow.to_account_info(),
                },
                &[&seeds],
            ),
            amount,
            a.mint.decimals,
        )?;
        a.launch.keys_settled += 1;
        emit!(Claimed {
            launch: launch_key,
            mint: a.launch.mint,
            owner: a.position.owner,
            number: a.position.number,
            tokens: amount,
        });
        Ok(())
    }
}

fn pay_from<'info>(
    system: &AccountInfo<'info>,
    from: &AccountInfo<'info>,
    to: AccountInfo<'info>,
    lamports: u64,
) -> Result<()> {
    if lamports == 0 {
        return Ok(());
    }
    system_program::transfer(
        CpiContext::new(
            system.clone(),
            system_program::Transfer { from: from.clone(), to },
        ),
        lamports,
    )
}

fn pay_from_escrow<'info>(
    system: &Program<'info, System>,
    escrow: &SystemAccount<'info>,
    to: &AccountInfo<'info>,
    seeds: &[&[u8]],
    lamports: u64,
) -> Result<()> {
    if lamports == 0 {
        return Ok(());
    }
    system_program::transfer(
        CpiContext::new_with_signer(
            system.to_account_info(),
            system_program::Transfer {
                from: escrow.to_account_info(),
                to: to.clone(),
            },
            &[seeds],
        ),
        lamports,
    )
}

// ---------------------------------------------------------------- accounts

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, Config>,
    /// The ZEC token keys are paid in.
    pub quote_mint: InterfaceAccount<'info, Mint>,
    pub system_program: Program<'info, System>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ConfigUpdate {
    pub terms: Option<Terms>,
    pub fee_recipient: Option<Pubkey>,
    pub amm_config: Option<Pubkey>,
    pub paused: Option<bool>,
    pub admin: Option<Pubkey>,
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = admin @ PadError::Unauthorized)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct CreateLaunch<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, address = config.fee_recipient)]
    pub fee_recipient: SystemAccount<'info>,
    #[account(
        init,
        signer,
        payer = creator,
        mint::token_program = token_program,
        mint::decimals = TOKEN_DECIMALS,
        mint::authority = launch,
        extensions::metadata_pointer::authority = launch,
        extensions::metadata_pointer::metadata_address = mint,
    )]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        init,
        payer = creator,
        space = 8 + Launch::INIT_SPACE,
        seeds = [b"launch", mint.key().as_ref()],
        bump
    )]
    pub launch: Box<Account<'info, Launch>>,
    #[account(mut, seeds = [b"escrow", launch.key().as_ref()], bump)]
    pub escrow: SystemAccount<'info>,
    #[account(
        init,
        payer = creator,
        associated_token::mint = mint,
        associated_token::authority = escrow,
        associated_token::token_program = token_program,
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(address = config.quote_mint, mint::token_program = quote_token_program)]
    pub quote_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        init,
        payer = creator,
        associated_token::mint = quote_mint,
        associated_token::authority = escrow,
        associated_token::token_program = quote_token_program,
    )]
    pub quote_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Program<'info, Token2022>,
    pub quote_token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct TakeKey<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [b"launch", launch.mint.as_ref()], bump = launch.bump)]
    pub launch: Box<Account<'info, Launch>>,
    /// CHECK: the launch's escrow address; only used to derive the vault.
    #[account(seeds = [b"escrow", launch.key().as_ref()], bump = launch.escrow_bump)]
    pub escrow: UncheckedAccount<'info>,
    #[account(address = launch.quote_mint, mint::token_program = quote_token_program)]
    pub quote_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        mut,
        token::mint = quote_mint,
        token::authority = buyer,
        token::token_program = quote_token_program,
    )]
    pub buyer_quote: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        mut,
        associated_token::mint = quote_mint,
        associated_token::authority = escrow,
        associated_token::token_program = quote_token_program,
    )]
    pub quote_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        init,
        payer = buyer,
        space = 8 + Position::INIT_SPACE,
        seeds = [b"position", launch.key().as_ref(), buyer.key().as_ref()],
        bump
    )]
    pub position: Box<Account<'info, Position>>,
    pub quote_token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Refund<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: must be the key's owner; receives the ZEC and the key
    /// account's rent.
    #[account(mut, address = position.owner)]
    pub owner: UncheckedAccount<'info>,
    #[account(mut, seeds = [b"launch", launch.mint.as_ref()], bump = launch.bump)]
    pub launch: Box<Account<'info, Launch>>,
    #[account(seeds = [b"escrow", launch.key().as_ref()], bump = launch.escrow_bump)]
    pub escrow: SystemAccount<'info>,
    #[account(address = launch.quote_mint, mint::token_program = quote_token_program)]
    pub quote_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        mut,
        associated_token::mint = quote_mint,
        associated_token::authority = escrow,
        associated_token::token_program = quote_token_program,
    )]
    pub quote_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        init_if_needed,
        payer = payer,
        associated_token::mint = quote_mint,
        associated_token::authority = owner,
        associated_token::token_program = quote_token_program,
    )]
    pub owner_quote: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        mut,
        close = owner,
        seeds = [b"position", launch.key().as_ref(), owner.key().as_ref()],
        bump = position.bump
    )]
    pub position: Box<Account<'info, Position>>,
    pub quote_token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ReclaimReserve<'info> {
    pub payer: Signer<'info>,
    /// CHECK: must be the launch's creator; receives the deposit.
    #[account(mut, address = launch.creator)]
    pub creator: UncheckedAccount<'info>,
    #[account(mut, seeds = [b"launch", launch.mint.as_ref()], bump = launch.bump)]
    pub launch: Box<Account<'info, Launch>>,
    #[account(mut, seeds = [b"escrow", launch.key().as_ref()], bump = launch.escrow_bump)]
    pub escrow: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct LaunchCoin<'info> {
    /// Pays the transaction fee and, if needed, the fee wallet's ZEC account.
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: the platform fee wallet from config.
    #[account(address = config.fee_recipient)]
    pub fee_recipient: UncheckedAccount<'info>,
    #[account(
        init_if_needed,
        payer = payer,
        associated_token::mint = quote_mint,
        associated_token::authority = fee_recipient,
        associated_token::token_program = quote_token_program,
    )]
    pub fee_quote: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: must be the launch's creator; gets back the unused deposit.
    #[account(mut, address = launch.creator)]
    pub creator: UncheckedAccount<'info>,
    #[account(mut, seeds = [b"launch", launch.mint.as_ref()], bump = launch.bump)]
    pub launch: Box<Account<'info, Launch>>,
    #[account(mut, seeds = [b"escrow", launch.key().as_ref()], bump = launch.escrow_bump)]
    pub escrow: SystemAccount<'info>,
    #[account(mut, address = launch.mint)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(address = launch.quote_mint, mint::token_program = quote_token_program)]
    pub quote_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = escrow,
        associated_token::token_program = token_2022_program,
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        mut,
        associated_token::mint = quote_mint,
        associated_token::authority = escrow,
        associated_token::token_program = quote_token_program,
    )]
    pub quote_vault: Box<InterfaceAccount<'info, TokenAccount>>,

    /// CHECK: must be Raydium CPMM, pinned in code (not taken from config).
    #[account(executable, address = pool::RAYDIUM_CPMM_ID @ PadError::InvalidPoolAccount)]
    pub pool_program: UncheckedAccount<'info>,
    /// CHECK: must be the configured AmmConfig, owned by the pool program.
    #[account(
        address = config.amm_config @ PadError::InvalidPoolAccount,
        owner = pool_program.key() @ PadError::InvalidPoolAccount
    )]
    pub amm_config: UncheckedAccount<'info>,
    /// CHECK: validated by the pool program (its vault/LP authority PDA).
    pub pool_authority: UncheckedAccount<'info>,
    /// CHECK: checked in the handler against the canonical pool PDA.
    #[account(mut)]
    pub pool_state: UncheckedAccount<'info>,
    /// CHECK: validated by the pool program (PDA of the pool).
    #[account(mut)]
    pub lp_mint: UncheckedAccount<'info>,
    /// CHECK: escrow's LP token account; created by the pool program, then
    /// emptied by the burn.
    #[account(mut)]
    pub escrow_lp: UncheckedAccount<'info>,
    /// CHECK: validated by the pool program (PDA of the pool).
    #[account(mut)]
    pub pool_vault_mint: UncheckedAccount<'info>,
    /// CHECK: validated by the pool program (PDA of the pool).
    #[account(mut)]
    pub pool_vault_quote: UncheckedAccount<'info>,
    /// CHECK: validated by the pool program (its fixed fee receiver).
    #[account(mut)]
    pub create_pool_fee: UncheckedAccount<'info>,
    /// CHECK: validated by the pool program (PDA of the pool).
    #[account(mut)]
    pub observation_state: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token>,
    pub token_2022_program: Program<'info, Token2022>,
    pub quote_token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: must be the key's owner; receives the coins and the key
    /// account's rent.
    #[account(mut, address = position.owner)]
    pub owner: UncheckedAccount<'info>,
    #[account(mut, seeds = [b"launch", launch.mint.as_ref()], bump = launch.bump)]
    pub launch: Box<Account<'info, Launch>>,
    #[account(seeds = [b"escrow", launch.key().as_ref()], bump = launch.escrow_bump)]
    pub escrow: SystemAccount<'info>,
    #[account(address = launch.mint)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = escrow,
        associated_token::token_program = token_program,
    )]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        init_if_needed,
        payer = payer,
        associated_token::mint = mint,
        associated_token::authority = owner,
        associated_token::token_program = token_program,
    )]
    pub owner_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(
        mut,
        close = owner,
        seeds = [b"position", launch.key().as_ref(), owner.key().as_ref()],
        bump = position.bump
    )]
    pub position: Box<Account<'info, Position>>,
    pub token_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

// ------------------------------------------------------------------ events

#[event]
pub struct LaunchCreated {
    pub launch: Pubkey,
    pub mint: Pubkey,
    pub creator: Pubkey,
    pub name: String,
    pub symbol: String,
    pub key_price: u64,
    pub keys: u16,
    pub deadline: i64,
}

#[event]
pub struct KeyTaken {
    pub launch: Pubkey,
    pub mint: Pubkey,
    pub owner: Pubkey,
    pub number: u16,
    pub key_price: u64,
    pub filled: bool,
}

#[event]
pub struct Refunded {
    pub launch: Pubkey,
    pub mint: Pubkey,
    pub owner: Pubkey,
    pub number: u16,
    pub amount: u64,
}

#[event]
pub struct Launched {
    pub launch: Pubkey,
    pub mint: Pubkey,
    pub pool: Pubkey,
    pub pool_quote: u64,
    pub pool_tokens: u64,
    pub tokens_burned: u64,
    pub lp_burned: u64,
    pub fee: u64,
}

#[event]
pub struct Claimed {
    pub launch: Pubkey,
    pub mint: Pubkey,
    pub owner: Pubkey,
    pub number: u16,
    pub tokens: u64,
}
