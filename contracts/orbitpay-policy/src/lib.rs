#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short, token, Address, BytesN, Env,
    String, Vec,
};

const DAY_IN_SECONDS: u64 = 86_400;
const MAX_RECENT_INVOICES: u32 = 25;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum OrbitPayError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Unauthorized = 3,
    ContractPaused = 4,
    InvalidAmount = 5,
    InvalidPolicy = 6,
    VendorNotAllowed = 7,
    DuplicateInvoice = 8,
    ExceedsInvoiceCap = 9,
    ExceedsDailyCap = 10,
    InvoiceNotFound = 11,
    InvoiceNotPending = 12,
    InsufficientTreasury = 13,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum InvoiceStatus {
    PendingApproval,
    Executed,
    Rejected,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyConfig {
    pub admin: Address,
    pub agent: Address,
    pub co_approver: Address,
    pub token: Address,
    pub per_invoice_cap: i128,
    pub daily_cap: i128,
    pub dual_approval_threshold: i128,
    pub paused: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoiceRecord {
    pub invoice_hash: BytesN<32>,
    pub invoice_ref: String,
    pub vendor: Address,
    pub amount: i128,
    pub proposer: Address,
    pub approver: Option<Address>,
    pub status: InvoiceStatus,
    pub created_at: u64,
    pub settled_at: Option<u64>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TreasuryStats {
    pub treasury_balance: i128,
    pub day_bucket: u64,
    pub daily_spent: i128,
    pub daily_remaining: i128,
    pub total_settled: i128,
    pub settled_count: u32,
    pub pending_count: u32,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Policy,
    Vendor(Address),
    Invoice(BytesN<32>),
    DailySpend(u64),
    TotalSettled,
    SettledCount,
    PendingCount,
    RecentInvoices,
}

#[contract]
pub struct OrbitPayPolicyContract;

fn load_policy(env: &Env) -> Result<PolicyConfig, OrbitPayError> {
    env.storage()
        .instance()
        .get(&DataKey::Policy)
        .ok_or(OrbitPayError::NotInitialized)
}

fn current_day_bucket(env: &Env) -> u64 {
    env.ledger().timestamp() / DAY_IN_SECONDS
}

fn get_daily_spend_for_bucket(env: &Env, bucket: u64) -> i128 {
    env.storage()
        .persistent()
        .get(&DataKey::DailySpend(bucket))
        .unwrap_or(0)
}

fn record_recent_invoice(env: &Env, invoice_hash: &BytesN<32>) {
    let mut recent: Vec<BytesN<32>> = env
        .storage()
        .instance()
        .get(&DataKey::RecentInvoices)
        .unwrap_or_else(|| Vec::new(env));
    recent.push_back(invoice_hash.clone());
    while recent.len() > MAX_RECENT_INVOICES {
        recent.remove(0);
    }
    env.storage().instance().set(&DataKey::RecentInvoices, &recent);
}

#[contractimpl]
impl OrbitPayPolicyContract {
    /// Initialize the OrbitPay policy treasury contract.
    pub fn init(
        env: Env,
        admin: Address,
        agent: Address,
        co_approver: Address,
        token: Address,
        per_invoice_cap: i128,
        daily_cap: i128,
        dual_approval_threshold: i128,
    ) -> Result<PolicyConfig, OrbitPayError> {
        if env.storage().instance().has(&DataKey::Policy) {
            return Err(OrbitPayError::AlreadyInitialized);
        }
        admin.require_auth();

        if per_invoice_cap <= 0
            || daily_cap <= 0
            || dual_approval_threshold < 0
            || per_invoice_cap > daily_cap
            || dual_approval_threshold > per_invoice_cap
        {
            return Err(OrbitPayError::InvalidPolicy);
        }

        let policy = PolicyConfig {
            admin,
            agent,
            co_approver,
            token,
            per_invoice_cap,
            daily_cap,
            dual_approval_threshold,
            paused: false,
        };
        env.storage().instance().set(&DataKey::Policy, &policy);
        env.storage().instance().set(&DataKey::TotalSettled, &0i128);
        env.storage().instance().set(&DataKey::SettledCount, &0u32);
        env.storage().instance().set(&DataKey::PendingCount, &0u32);

        env.events().publish((symbol_short!("orbitpay"), symbol_short!("init")), policy.clone());
        Ok(policy)
    }

    /// Add or update an allowlisted vendor address with a human-readable label.
    pub fn allow_vendor(env: Env, vendor: Address, label: String) -> Result<(), OrbitPayError> {
        let policy = load_policy(&env)?;
        policy.admin.require_auth();
        env.storage()
            .persistent()
            .set(&DataKey::Vendor(vendor.clone()), &label);
        env.events()
            .publish((symbol_short!("orbitpay"), symbol_short!("v_allow")), (vendor, label));
        Ok(())
    }

    /// Remove a vendor from the allowlist.
    pub fn revoke_vendor(env: Env, vendor: Address) -> Result<(), OrbitPayError> {
        let policy = load_policy(&env)?;
        policy.admin.require_auth();
        env.storage()
            .persistent()
            .remove(&DataKey::Vendor(vendor.clone()));
        env.events()
            .publish((symbol_short!("orbitpay"), symbol_short!("v_revk")), vendor);
        Ok(())
    }

    /// Update policy spend limits.
    pub fn update_policy(
        env: Env,
        per_invoice_cap: i128,
        daily_cap: i128,
        dual_approval_threshold: i128,
    ) -> Result<PolicyConfig, OrbitPayError> {
        let mut policy = load_policy(&env)?;
        policy.admin.require_auth();

        if per_invoice_cap <= 0
            || daily_cap <= 0
            || dual_approval_threshold < 0
            || per_invoice_cap > daily_cap
            || dual_approval_threshold > per_invoice_cap
        {
            return Err(OrbitPayError::InvalidPolicy);
        }

        policy.per_invoice_cap = per_invoice_cap;
        policy.daily_cap = daily_cap;
        policy.dual_approval_threshold = dual_approval_threshold;
        env.storage().instance().set(&DataKey::Policy, &policy);
        env.events()
            .publish((symbol_short!("orbitpay"), symbol_short!("p_upd")), policy.clone());
        Ok(policy)
    }

    /// Emergency pause/unpause circuit breaker.
    pub fn set_paused(env: Env, paused: bool) -> Result<bool, OrbitPayError> {
        let mut policy = load_policy(&env)?;
        policy.admin.require_auth();
        policy.paused = paused;
        env.storage().instance().set(&DataKey::Policy, &policy);
        env.events()
            .publish((symbol_short!("orbitpay"), symbol_short!("paused")), paused);
        Ok(paused)
    }

    /// Propose an invoice payment. Auto-settles if <= dual_approval_threshold;
    /// otherwise holds in PendingApproval for controller co-approval.
    pub fn propose_invoice(
        env: Env,
        caller: Address,
        invoice_hash: BytesN<32>,
        vendor: Address,
        amount: i128,
        invoice_ref: String,
    ) -> Result<InvoiceRecord, OrbitPayError> {
        let policy = load_policy(&env)?;
        caller.require_auth();

        if caller != policy.agent && caller != policy.admin {
            return Err(OrbitPayError::Unauthorized);
        }
        if policy.paused {
            return Err(OrbitPayError::ContractPaused);
        }
        if amount <= 0 {
            return Err(OrbitPayError::InvalidAmount);
        }
        if !env.storage().persistent().has(&DataKey::Vendor(vendor.clone())) {
            return Err(OrbitPayError::VendorNotAllowed);
        }
        if env
            .storage()
            .persistent()
            .has(&DataKey::Invoice(invoice_hash.clone()))
        {
            return Err(OrbitPayError::DuplicateInvoice);
        }
        if amount > policy.per_invoice_cap {
            return Err(OrbitPayError::ExceedsInvoiceCap);
        }

        let bucket = current_day_bucket(&env);
        let daily_spent = get_daily_spend_for_bucket(&env, bucket);
        if daily_spent + amount > policy.daily_cap {
            return Err(OrbitPayError::ExceedsDailyCap);
        }

        let now = env.ledger().timestamp();

        if amount <= policy.dual_approval_threshold {
            // Check treasury balance and settle atomically
            let token_client = token::Client::new(&env, &policy.token);
            let balance = token_client.balance(&env.current_contract_address());
            if balance < amount {
                return Err(OrbitPayError::InsufficientTreasury);
            }
            token_client.transfer(&env.current_contract_address(), &vendor, &amount);

            env.storage()
                .persistent()
                .set(&DataKey::DailySpend(bucket), &(daily_spent + amount));

            let total_settled: i128 = env
                .storage()
                .instance()
                .get(&DataKey::TotalSettled)
                .unwrap_or(0);
            let settled_count: u32 = env
                .storage()
                .instance()
                .get(&DataKey::SettledCount)
                .unwrap_or(0);
            env.storage()
                .instance()
                .set(&DataKey::TotalSettled, &(total_settled + amount));
            env.storage()
                .instance()
                .set(&DataKey::SettledCount, &(settled_count + 1));

            let record = InvoiceRecord {
                invoice_hash: invoice_hash.clone(),
                invoice_ref: invoice_ref.clone(),
                vendor: vendor.clone(),
                amount,
                proposer: caller,
                approver: None,
                status: InvoiceStatus::Executed,
                created_at: now,
                settled_at: Some(now),
            };
            env.storage()
                .persistent()
                .set(&DataKey::Invoice(invoice_hash.clone()), &record);
            record_recent_invoice(&env, &invoice_hash);

            env.events().publish(
                (symbol_short!("orbitpay"), symbol_short!("settled")),
                (invoice_hash, vendor, amount, invoice_ref),
            );
            Ok(record)
        } else {
            // Hold for dual approval
            let pending_count: u32 = env
                .storage()
                .instance()
                .get(&DataKey::PendingCount)
                .unwrap_or(0);
            env.storage()
                .instance()
                .set(&DataKey::PendingCount, &(pending_count + 1));

            let record = InvoiceRecord {
                invoice_hash: invoice_hash.clone(),
                invoice_ref: invoice_ref.clone(),
                vendor: vendor.clone(),
                amount,
                proposer: caller,
                approver: None,
                status: InvoiceStatus::PendingApproval,
                created_at: now,
                settled_at: None,
            };
            env.storage()
                .persistent()
                .set(&DataKey::Invoice(invoice_hash.clone()), &record);
            record_recent_invoice(&env, &invoice_hash);

            env.events().publish(
                (symbol_short!("orbitpay"), symbol_short!("held")),
                (invoice_hash, vendor, amount, invoice_ref),
            );
            Ok(record)
        }
    }

    /// Second-signer approval for held invoices above dual_approval_threshold.
    pub fn approve_invoice(
        env: Env,
        approver: Address,
        invoice_hash: BytesN<32>,
    ) -> Result<InvoiceRecord, OrbitPayError> {
        let policy = load_policy(&env)?;
        approver.require_auth();

        if approver != policy.co_approver && approver != policy.admin {
            return Err(OrbitPayError::Unauthorized);
        }
        if policy.paused {
            return Err(OrbitPayError::ContractPaused);
        }

        let mut record: InvoiceRecord = env
            .storage()
            .persistent()
            .get(&DataKey::Invoice(invoice_hash.clone()))
            .ok_or(OrbitPayError::InvoiceNotFound)?;

        if record.status != InvoiceStatus::PendingApproval {
            return Err(OrbitPayError::InvoiceNotPending);
        }
        if !env
            .storage()
            .persistent()
            .has(&DataKey::Vendor(record.vendor.clone()))
        {
            return Err(OrbitPayError::VendorNotAllowed);
        }

        let bucket = current_day_bucket(&env);
        let daily_spent = get_daily_spend_for_bucket(&env, bucket);
        if daily_spent + record.amount > policy.daily_cap {
            return Err(OrbitPayError::ExceedsDailyCap);
        }

        let token_client = token::Client::new(&env, &policy.token);
        let balance = token_client.balance(&env.current_contract_address());
        if balance < record.amount {
            return Err(OrbitPayError::InsufficientTreasury);
        }
        token_client.transfer(&env.current_contract_address(), &record.vendor, &record.amount);

        env.storage()
            .persistent()
            .set(&DataKey::DailySpend(bucket), &(daily_spent + record.amount));

        let total_settled: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalSettled)
            .unwrap_or(0);
        let settled_count: u32 = env
            .storage()
            .instance()
            .get(&DataKey::SettledCount)
            .unwrap_or(0);
        let pending_count: u32 = env
            .storage()
            .instance()
            .get(&DataKey::PendingCount)
            .unwrap_or(0);

        env.storage()
            .instance()
            .set(&DataKey::TotalSettled, &(total_settled + record.amount));
        env.storage()
            .instance()
            .set(&DataKey::SettledCount, &(settled_count + 1));
        if pending_count > 0 {
            env.storage()
                .instance()
                .set(&DataKey::PendingCount, &(pending_count - 1));
        }

        let now = env.ledger().timestamp();
        record.status = InvoiceStatus::Executed;
        record.approver = Some(approver.clone());
        record.settled_at = Some(now);
        env.storage()
            .persistent()
            .set(&DataKey::Invoice(invoice_hash.clone()), &record);

        env.events().publish(
            (symbol_short!("orbitpay"), symbol_short!("apprv_st")),
            (invoice_hash, record.vendor.clone(), record.amount, approver),
        );
        Ok(record)
    }

    /// Reject a held invoice while preserving its invoice_hash to prevent replay.
    pub fn reject_invoice(
        env: Env,
        approver: Address,
        invoice_hash: BytesN<32>,
    ) -> Result<InvoiceRecord, OrbitPayError> {
        let policy = load_policy(&env)?;
        approver.require_auth();

        if approver != policy.co_approver && approver != policy.admin {
            return Err(OrbitPayError::Unauthorized);
        }

        let mut record: InvoiceRecord = env
            .storage()
            .persistent()
            .get(&DataKey::Invoice(invoice_hash.clone()))
            .ok_or(OrbitPayError::InvoiceNotFound)?;

        if record.status != InvoiceStatus::PendingApproval {
            return Err(OrbitPayError::InvoiceNotPending);
        }

        let pending_count: u32 = env
            .storage()
            .instance()
            .get(&DataKey::PendingCount)
            .unwrap_or(0);
        if pending_count > 0 {
            env.storage()
                .instance()
                .set(&DataKey::PendingCount, &(pending_count - 1));
        }

        record.status = InvoiceStatus::Rejected;
        record.approver = Some(approver.clone());
        env.storage()
            .persistent()
            .set(&DataKey::Invoice(invoice_hash.clone()), &record);

        env.events().publish(
            (symbol_short!("orbitpay"), symbol_short!("rejected")),
            (invoice_hash, approver),
        );
        Ok(record)
    }

    pub fn get_policy(env: Env) -> Result<PolicyConfig, OrbitPayError> {
        load_policy(&env)
    }

    pub fn is_vendor_allowed(env: Env, vendor: Address) -> bool {
        env.storage().persistent().has(&DataKey::Vendor(vendor))
    }

    pub fn get_vendor_label(env: Env, vendor: Address) -> Option<String> {
        env.storage().persistent().get(&DataKey::Vendor(vendor))
    }

    pub fn get_invoice(env: Env, invoice_hash: BytesN<32>) -> Option<InvoiceRecord> {
        env.storage().persistent().get(&DataKey::Invoice(invoice_hash))
    }

    pub fn list_recent_invoices(env: Env) -> Vec<BytesN<32>> {
        env.storage()
            .instance()
            .get(&DataKey::RecentInvoices)
            .unwrap_or_else(|| Vec::new(&env))
    }

    pub fn get_stats(env: Env) -> Result<TreasuryStats, OrbitPayError> {
        let policy = load_policy(&env)?;
        let token_client = token::Client::new(&env, &policy.token);
        let treasury_balance = token_client.balance(&env.current_contract_address());
        let day_bucket = current_day_bucket(&env);
        let daily_spent = get_daily_spend_for_bucket(&env, day_bucket);
        let daily_remaining = if policy.daily_cap > daily_spent {
            policy.daily_cap - daily_spent
        } else {
            0
        };
        let total_settled: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalSettled)
            .unwrap_or(0);
        let settled_count: u32 = env
            .storage()
            .instance()
            .get(&DataKey::SettledCount)
            .unwrap_or(0);
        let pending_count: u32 = env
            .storage()
            .instance()
            .get(&DataKey::PendingCount)
            .unwrap_or(0);

        Ok(TreasuryStats {
            treasury_balance,
            day_bucket,
            daily_spent,
            daily_remaining,
            total_settled,
            settled_count,
            pending_count,
        })
    }
}

#[cfg(test)]
mod test;
