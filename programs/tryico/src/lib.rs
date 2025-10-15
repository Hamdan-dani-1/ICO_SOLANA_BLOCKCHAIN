use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::token::{Token, TokenAccount, MintTo, mint_to};
use anchor_spl::associated_token::AssociatedToken;

// for invoking signed transfers from the treasury PDA
use anchor_lang::solana_program::{program::invoke_signed, system_instruction};

declare_id!("AQxr61FzvJSA8YCMdwsmgSSnTKD28qH3ozZoHriCiXGo");

#[program]
pub mod tryico {
    use super::*;

    pub fn initialize_ico(ctx: Context<InitializeIco>, price: u64) -> Result<()> {
        let sale = &mut ctx.accounts.sale;
        sale.owner = ctx.accounts.signer.key();
        sale.tokenmint = ctx.accounts.tokenmint.key();
        sale.treasury = ctx.accounts.treasury.key();
        sale.price = price;
        sale.bump = ctx.bumps.sale;
        sale.treasury_bump = ctx.bumps.treasury;

        Ok(())
    }

    pub fn buytoken(ctx: Context<Buytoken>, amount: u64) -> Result<()> {
        let sale = &ctx.accounts.sale;

        // Calculate total cost in lamports (SOL)
        let total_cost = amount
            .checked_mul(sale.price)
            .ok_or(ErrorCode::MathOverflow)?;

        // Transfer SOL from buyer to treasury
        let transfer_cpi_account = system_program::Transfer {
            from: ctx.accounts.signer.to_account_info(),
            to: ctx.accounts.treasury.to_account_info(),
        };
        let transfer_cpi_ctx = CpiContext::new(
            ctx.accounts.system_program.to_account_info(),
            transfer_cpi_account,
        );
        system_program::transfer(transfer_cpi_ctx, total_cost)?;

        // Create token account if it doesn't exist (ATA)
        if ctx.accounts.buyer_token_account.owner == &system_program::ID {
            let cpi_accounts = anchor_spl::associated_token::Create {
                payer: ctx.accounts.signer.to_account_info(),
                associated_token: ctx.accounts.buyer_token_account.to_account_info(),
                authority: ctx.accounts.signer.to_account_info(),
                mint: ctx.accounts.tokenmint.to_account_info(),
                system_program: ctx.accounts.system_program.to_account_info(),
                token_program: ctx.accounts.token_program.to_account_info(),
            };
            let cpi_ctx = CpiContext::new(
                ctx.accounts.associated_token_program.to_account_info(),
                cpi_accounts,
            );
            anchor_spl::associated_token::create(cpi_ctx)?;
        }

        // Mint tokens to buyer's token account (sale PDA must be mint authority)
        let tokenmint_key = ctx.accounts.tokenmint.key();
        let seeds = &[
            b"sale",
            tokenmint_key.as_ref(),
            &[sale.bump],
        ];
        let signer_seeds = &[&seeds[..]];

        let mint_cpi_accounts = MintTo {
            mint: ctx.accounts.tokenmint.to_account_info(),
            to: ctx.accounts.buyer_token_account.to_account_info(),
            authority: ctx.accounts.sale.to_account_info(),
        };
        let mint_cpi_ctx = CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            mint_cpi_accounts,
            signer_seeds,
        );
        mint_to(mint_cpi_ctx, amount)?;

        Ok(())
    }

    /// Withdraw lamports from the treasury PDA to the sale owner (receiver).
    /// Only the sale.owner (enforced in accounts) can call this.
    pub fn withdraw(ctx: Context<Withdraw>, amount: u64) -> Result<()> {
        let sale = &ctx.accounts.sale;

        // Build the PDA signer seeds for the treasury (same as when it was created)
        let tokenmint_key = ctx.accounts.tokenmint.key();
        let seeds = &[
            b"treasury",
            tokenmint_key.as_ref(),
            &[sale.treasury_bump],
        ];
        let signer_seeds = &[&seeds[..]];

        // System instruction to transfer lamports from treasury -> receiver
        let ix = system_instruction::transfer(
            &ctx.accounts.treasury.key(),
            &ctx.accounts.receiver.key(),
            amount,
        );

        // invoke_signed so the program can move lamports from the treasury PDA
        invoke_signed(
            &ix,
            &[
                ctx.accounts.treasury.to_account_info(),
                ctx.accounts.receiver.to_account_info(),
                ctx.accounts.system_program.to_account_info(),
            ],
            signer_seeds,
        )?;

        Ok(())
    }
}

#[derive(Accounts)]
pub struct InitializeIco<'info> {
    #[account(
        init,
        payer = signer,
        space = 8 + Sale::INIT_SPACE,
        seeds = [b"sale", tokenmint.key().as_ref()],
        bump
    )]
    pub sale: Account<'info, Sale>,

    /// CHECK: The token mint account (must already exist)
    #[account(mut)]
    pub tokenmint: UncheckedAccount<'info>,

    /// CHECK: Treasury PDA to receive SOL payments
    #[account(
        init,
        payer = signer,
        space = 8,
        seeds = [b"treasury", tokenmint.key().as_ref()],
        bump
    )]
    pub treasury: UncheckedAccount<'info>,

    #[account(mut)]
    pub signer: Signer<'info>,

    pub system_program: Program<'info, System>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Buytoken<'info> {
    #[account(
        seeds = [b"sale", tokenmint.key().as_ref()],
        bump = sale.bump,
    )]
    pub sale: Account<'info, Sale>,

    /// CHECK: Token mint account
    #[account(mut)]
    pub tokenmint: UncheckedAccount<'info>,

    /// CHECK: Treasury PDA that receives SOL payments
    #[account(
        mut,
        seeds = [b"treasury", tokenmint.key().as_ref()],
        bump = sale.treasury_bump,
    )]
    pub treasury: UncheckedAccount<'info>,

    /// CHECK: Buyer's associated token account (may not exist yet)
    #[account(mut)]
    pub buyer_token_account: UncheckedAccount<'info>,

    #[account(mut)]
    pub signer: Signer<'info>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    /// CHECK: Token mint account used for deriving PDAs
    #[account(mut)]
    pub tokenmint: UncheckedAccount<'info>,

    #[account(
        seeds = [b"sale", tokenmint.key().as_ref()],
        bump = sale.bump,
    )]
    pub sale: Account<'info, Sale>,

    /// CHECK: Treasury PDA (holds lamports)
    #[account(
        mut,
        seeds = [b"treasury", tokenmint.key().as_ref()],
        bump = sale.treasury_bump,
    )]
    pub treasury: UncheckedAccount<'info>,

    /// The receiver of withdrawn lamports; must be the sale.owner (enforced by address)
    #[account(mut, address = sale.owner)]
    pub receiver: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[account]
#[derive(InitSpace)]
pub struct Sale {
    pub owner: Pubkey,
    pub tokenmint: Pubkey,
    pub treasury: Pubkey,
    pub price: u64,
    pub bump: u8,
    pub treasury_bump: u8,
}

#[error_code]
pub enum ErrorCode {
    #[msg("Math overflow")]
    MathOverflow,
}
