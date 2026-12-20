CREATE OR REPLACE VIEW project_balances AS
SELECT c.id, c.org_id, o.name AS organization, c.title, c.category, c.public_summary,
       c.goal_cop, c.status, c.trustless_contract_id,
       COALESCE((SELECT sum(d.amount_cop) FROM donation_receipts d
                 WHERE d.campaign_id=c.id AND d.receipt_status='EscrowFunded'
                   AND (c.trustless_contract_id IS NULL OR NOT d.simulated)),0)::integer AS raised,
       COALESCE((SELECT sum(m.amount_cop) FROM milestones m
                 WHERE m.campaign_id=c.id AND m.status='Released'
                   AND (c.trustless_contract_id IS NULL OR m.release_tx_hash IS NOT NULL)),0)::integer AS released
FROM campaigns c JOIN organizations o ON o.id=c.org_id;
