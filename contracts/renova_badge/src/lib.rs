#![no_std]

use soroban_sdk::{contract, contracterror, contractimpl, contracttype, symbol_short, Address, Env};

const INSTANCE_LIFETIME_THRESHOLD: u32 = 17_280; // ~1 day of ledgers
const INSTANCE_BUMP_AMOUNT: u32 = 518_400; // ~30 days of ledgers
const BADGE_LIFETIME_THRESHOLD: u32 = 120_960; // ~7 days of ledgers
const BADGE_BUMP_AMOUNT: u32 = 1_555_200; // ~90 days of ledgers

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum BadgeError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    AlreadyActive = 3,
    NotActive = 4,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum BadgeStatus {
    None = 0,
    Active = 1,
    Revoked = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BadgeRecord {
    pub status: BadgeStatus,
    pub issued_at: u64,
    pub revoked_at: u64,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Badge(Address),
}

#[contract]
pub struct RenovaBadgeContract;

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_LIFETIME_THRESHOLD, INSTANCE_BUMP_AMOUNT);
}

fn require_admin(env: &Env) -> Result<Address, BadgeError> {
    let admin: Address = env
        .storage()
        .instance()
        .get(&DataKey::Admin)
        .ok_or(BadgeError::NotInitialized)?;
    admin.require_auth();
    extend_instance(env);
    Ok(admin)
}

#[contractimpl]
impl RenovaBadgeContract {
    /// Initializes the contract with the Foundation administrator address.
    /// Can only be called once.
    pub fn init(env: Env, admin: Address) -> Result<(), BadgeError> {
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(BadgeError::AlreadyInitialized);
        }
        admin.require_auth();
        env.storage().instance().set(&DataKey::Admin, &admin);
        extend_instance(&env);
        env.events()
            .publish((symbol_short!("renova"), symbol_short!("init")), admin);
        Ok(())
    }

    /// Returns the configured administrator address.
    pub fn admin(env: Env) -> Result<Address, BadgeError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(BadgeError::NotInitialized)?;
        extend_instance(&env);
        Ok(admin)
    }

    /// Grants an active RENOVA credential to an organization wallet.
    /// Requires administrator signature. Rejects duplicate grants while active.
    pub fn grant_badge(env: Env, org: Address) -> Result<BadgeStatus, BadgeError> {
        let _admin = require_admin(&env)?;
        let key = DataKey::Badge(org.clone());
        let existing: Option<BadgeRecord> = env.storage().persistent().get(&key);

        if let Some(record) = existing {
            if record.status == BadgeStatus::Active {
                return Err(BadgeError::AlreadyActive);
            }
        }

        let record = BadgeRecord {
            status: BadgeStatus::Active,
            issued_at: env.ledger().timestamp(),
            revoked_at: 0,
        };
        env.storage().persistent().set(&key, &record);
        env.storage()
            .persistent()
            .extend_ttl(&key, BADGE_LIFETIME_THRESHOLD, BADGE_BUMP_AMOUNT);

        env.events()
            .publish((symbol_short!("renova"), symbol_short!("grant")), org);
        Ok(BadgeStatus::Active)
    }

    /// Revokes an active RENOVA credential while preserving on-chain history.
    /// Requires administrator signature.
    pub fn revoke_badge(env: Env, org: Address) -> Result<BadgeStatus, BadgeError> {
        let _admin = require_admin(&env)?;
        let key = DataKey::Badge(org.clone());
        let mut record: BadgeRecord = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(BadgeError::NotActive)?;

        if record.status != BadgeStatus::Active {
            return Err(BadgeError::NotActive);
        }

        record.status = BadgeStatus::Revoked;
        record.revoked_at = env.ledger().timestamp();
        env.storage().persistent().set(&key, &record);
        env.storage()
            .persistent()
            .extend_ttl(&key, BADGE_LIFETIME_THRESHOLD, BADGE_BUMP_AMOUNT);

        env.events()
            .publish((symbol_short!("renova"), symbol_short!("revoke")), org);
        Ok(BadgeStatus::Revoked)
    }

    /// Checks whether an organization wallet currently holds an Active RENOVA credential.
    pub fn has_active_badge(env: Env, org: Address) -> bool {
        let key = DataKey::Badge(org);
        match env.storage().persistent().get::<DataKey, BadgeRecord>(&key) {
            Some(record) => record.status == BadgeStatus::Active,
            None => false,
        }
    }

    /// Returns the explicit badge status (None, Active, or Revoked).
    pub fn badge_status(env: Env, org: Address) -> BadgeStatus {
        let key = DataKey::Badge(org);
        match env.storage().persistent().get::<DataKey, BadgeRecord>(&key) {
            Some(record) => record.status,
            None => BadgeStatus::None,
        }
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::Address as _;
    use soroban_sdk::Env;

    #[test]
    fn lifecycle_init_grant_revoke_and_regrant() {
        let env = Env::default();
        env.mock_all_auths();

        let contract_id = env.register(RenovaBadgeContract, ());
        let client = RenovaBadgeContractClient::new(&env, &contract_id);

        let admin = Address::generate(&env);
        let org = Address::generate(&env);

        client.init(&admin);
        assert_eq!(client.admin(), admin);
        assert!(!client.has_active_badge(&org));
        assert_eq!(client.badge_status(&org), BadgeStatus::None);

        // Second init must fail.
        assert_eq!(
            client.try_init(&admin),
            Err(Ok(BadgeError::AlreadyInitialized))
        );

        // Grant badge activates the credential.
        assert_eq!(client.grant_badge(&org), BadgeStatus::Active);
        assert!(client.has_active_badge(&org));
        assert_eq!(client.badge_status(&org), BadgeStatus::Active);

        // Duplicate grant while active must fail.
        assert_eq!(
            client.try_grant_badge(&org),
            Err(Ok(BadgeError::AlreadyActive))
        );

        // Revoke disables active status while preserving Revoked history.
        assert_eq!(client.revoke_badge(&org), BadgeStatus::Revoked);
        assert!(!client.has_active_badge(&org));
        assert_eq!(client.badge_status(&org), BadgeStatus::Revoked);

        // Revoking again fails cleanly.
        assert_eq!(
            client.try_revoke_badge(&org),
            Err(Ok(BadgeError::NotActive))
        );

        // Re-granting after revocation succeeds if admin approves again.
        assert_eq!(client.grant_badge(&org), BadgeStatus::Active);
        assert!(client.has_active_badge(&org));
    }

    #[test]
    #[should_panic]
    fn unauthorized_grant_is_rejected() {
        let env = Env::default();
        let contract_id = env.register(RenovaBadgeContract, ());
        let client = RenovaBadgeContractClient::new(&env, &contract_id);

        let admin = Address::generate(&env);
        let org = Address::generate(&env);

        env.mock_all_auths();
        client.init(&admin);

        // Clear mocked auths so admin signature is not present.
        env.set_auths(&[]);
        client.grant_badge(&org);
    }

    #[test]
    fn uninitialized_calls_fail() {
        let env = Env::default();
        env.mock_all_auths();

        let contract_id = env.register(RenovaBadgeContract, ());
        let client = RenovaBadgeContractClient::new(&env, &contract_id);
        let org = Address::generate(&env);

        assert_eq!(
            client.try_grant_badge(&org),
            Err(Ok(BadgeError::NotInitialized))
        );
        assert_eq!(
            client.try_revoke_badge(&org),
            Err(Ok(BadgeError::NotInitialized))
        );
        assert!(!client.has_active_badge(&org));
    }
}
