# Taskmarket Income Agent

Autonomous worker for Taskmarket Claim-mode tasks.

Pipeline: scan Claim tasks -> filter -> claim one -> execute -> QA -> submit -> monitor review -> settle -> track USDC.

This repository intentionally does not copy Make.fun wallet credentials, API keys, or Solana logic.

Required GitHub Actions secret:
TASKMARKET_PRIVATE_KEY = dedicated EVM private key for this worker wallet.

Never put the key in source code or prompts. The first version uses Base mainnet and creates an encrypted runner keystore from the secret on every run.

The agent deliberately does not auto-claim staked tasks.
