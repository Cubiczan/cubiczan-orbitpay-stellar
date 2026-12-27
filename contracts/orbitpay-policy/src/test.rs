#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, BytesN, Env, String,
};

fn setup() -> (
    Env,
    OrbitPayPolicyContractClient<'static>,
    Address,
    Address,
    Address,
    Address,
    Address,
    Address,
) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_798_329_600; // Dec 27, 2026
    });

    let admin = Address::generate(&env);
    let agent = Address::generate(&env);
    let co_approver = Address::generate(&env);
    let vendor = Address::generate(&env);

    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    let stellar_asset = StellarAssetClient::new(&env, &token_id);

    let contract_id = env.register(OrbitPayPolicyContract, ());
    let client = OrbitPayPolicyContractClient::new(&env, &contract_id);

    // 1 XLM = 10_000_000 stroops
    // per_invoice_cap = 500 XLM, daily_cap = 1000 XLM, dual_approval_threshold = 100 XLM
    client.init(
        &admin,
        &agent,
        &co_approver,
        &token_id,
        &(500 * 10_000_000),
        &(1_000 * 10_000_000),
        &(100 * 10_000_000),
    );

    // Fund contract treasury with 2000 XLM
    stellar_asset.mint(&contract_id, &(2_000 * 10_000_000));
    client.allow_vendor(&vendor, &String::from_str(&env, "Acme Cloud Infra"));

    (env, client, contract_id, token_id, admin, agent, co_approver, vendor)
}

#[test]
fn test_auto_settle_within_dual_approval_threshold() {
    let (env, client, _cid, token_id, _admin, agent, _co, vendor) = setup();
    let hash = BytesN::from_array(&env, &[1u8; 32]);
    let rec = client.propose_invoice(
        &agent,
        &hash,
        &vendor,
        &(50 * 10_000_000),
        &String::from_str(&env, "INV-2026-001"),
    );

    assert_eq!(rec.status, InvoiceStatus::Executed);
    assert_eq!(rec.amount, 50 * 10_000_000);

    let token = TokenClient::new(&env, &token_id);
    assert_eq!(token.balance(&vendor), 50 * 10_000_000);

    let stats = client.get_stats();
    assert_eq!(stats.settled_count, 1);
    assert_eq!(stats.daily_spent, 50 * 10_000_000);
    assert_eq!(stats.pending_count, 0);
}

#[test]
fn test_hold_and_dual_approve_above_threshold() {
    let (env, client, _cid, token_id, _admin, agent, co_approver, vendor) = setup();
    let hash = BytesN::from_array(&env, &[2u8; 32]);

    // 250 XLM > 100 XLM threshold -> held
    let held = client.propose_invoice(
        &agent,
        &hash,
        &vendor,
        &(250 * 10_000_000),
        &String::from_str(&env, "INV-2026-002"),
    );
    assert_eq!(held.status, InvoiceStatus::PendingApproval);
    let token = TokenClient::new(&env, &token_id);
    assert_eq!(token.balance(&vendor), 0);

    // Co-approver approves -> settled
    let settled = client.approve_invoice(&co_approver, &hash);
    assert_eq!(settled.status, InvoiceStatus::Executed);
    assert_eq!(settled.approver, Some(co_approver));
    assert_eq!(token.balance(&vendor), 250 * 10_000_000);

    let stats = client.get_stats();
    assert_eq!(stats.settled_count, 1);
    assert_eq!(stats.pending_count, 0);
}

#[test]
fn test_rejects_duplicate_unapproved_vendor_and_cap_breach() {
    let (env, client, _cid, _token_id, _admin, agent, _co, vendor) = setup();
    let rogue_vendor = Address::generate(&env);

    // Unapproved vendor
    let res1 = client.try_propose_invoice(
        &agent,
        &BytesN::from_array(&env, &[3u8; 32]),
        &rogue_vendor,
        &(10 * 10_000_000),
        &String::from_str(&env, "INV-ROGUE"),
    );
    assert_eq!(res1, Err(Ok(OrbitPayError::VendorNotAllowed)));

    // Exceeds per-invoice cap (600 > 500)
    let res2 = client.try_propose_invoice(
        &agent,
        &BytesN::from_array(&env, &[4u8; 32]),
        &vendor,
        &(600 * 10_000_000),
        &String::from_str(&env, "INV-HUGE"),
    );
    assert_eq!(res2, Err(Ok(OrbitPayError::ExceedsInvoiceCap)));

    // Duplicate invoice hash guard
    let dup_hash = BytesN::from_array(&env, &[5u8; 32]);
    client.propose_invoice(
        &agent,
        &dup_hash,
        &vendor,
        &(25 * 10_000_000),
        &String::from_str(&env, "INV-DUP"),
    );
    let res3 = client.try_propose_invoice(
        &agent,
        &dup_hash,
        &vendor,
        &(25 * 10_000_000),
        &String::from_str(&env, "INV-DUP"),
    );
    assert_eq!(res3, Err(Ok(OrbitPayError::DuplicateInvoice)));
}

#[test]
fn test_daily_cap_and_circuit_breaker() {
    let (env, client, _cid, _token_id, _admin, agent, co_approver, vendor) = setup();

    // Spend 500 + 500 = 1000 XLM (daily cap)
    let h1 = BytesN::from_array(&env, &[10u8; 32]);
    let h2 = BytesN::from_array(&env, &[11u8; 32]);
    let h3 = BytesN::from_array(&env, &[12u8; 32]);
    client.propose_invoice(&agent, &h1, &vendor, &(500 * 10_000_000), &String::from_str(&env, "INV-D1"));
    client.approve_invoice(&co_approver, &h1);
    client.propose_invoice(&agent, &h2, &vendor, &(500 * 10_000_000), &String::from_str(&env, "INV-D2"));
    client.approve_invoice(&co_approver, &h2);

    // Next invoice breaches daily cap
    let breach = client.try_propose_invoice(
        &agent,
        &h3,
        &vendor,
        &(1 * 10_000_000),
        &String::from_str(&env, "INV-D3"),
    );
    assert_eq!(breach, Err(Ok(OrbitPayError::ExceedsDailyCap)));

    // Next UTC day resets daily bucket, but pause circuit breaker blocks
    env.ledger().with_mut(|li| li.timestamp += DAY_IN_SECONDS);
    client.set_paused(&true);
    let paused_res = client.try_propose_invoice(
        &agent,
        &h3,
        &vendor,
        &(10 * 10_000_000),
        &String::from_str(&env, "INV-D3"),
    );
    assert_eq!(paused_res, Err(Ok(OrbitPayError::ContractPaused)));
}
