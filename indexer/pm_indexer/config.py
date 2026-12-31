from __future__ import annotations

import os
from dataclasses import dataclass, field

try:
    from dotenv import load_dotenv
except ImportError:  # production images can supply real env vars only
    load_dotenv = None

if load_dotenv is not None:
    from pathlib import Path

    load_dotenv()
    load_dotenv(Path(__file__).resolve().parents[2] / ".env")


def _bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


POLYMARKET_MAINNET_CTF = "0x4d97dcd97ec945f40cf65f87097ace5ea0476045"


@dataclass(frozen=True)
class Settings:
    database_url: str = "sqlite:///./pm_indexer.db"
    event_source: str = "soroban"
    mercury_base_url: str = "https://testnet.mercurydata.app/rest"
    mercury_auth: str = ""
    clob_contract_id: str = ""
    page_limit: int = 200
    poll_interval: float = 3.0
    start_cursor: int = 0
    soroban_start_ledger: int = 0
    soroban_lookback_ledgers: int = 9_000
    soroban_max_pages: int = 100
    webhook_secret: str | None = None
    cors_origins: tuple[str, ...] = ("*",)
    start_poller: bool = True
    soroban_rpc_url: str = "https://soroban-testnet.stellar.org"
    stellar_network_passphrase: str = "Test SDF Network ; September 2015"
    sync_lock_key: int = 0x53544152
    enable_ledger_enrichment: bool = True
    matcher_secret: str | None = field(default=None, repr=False)
    matcher_interval: float = 5.0

    gamma_api_url: str = "https://gamma-api.polymarket.com"
    polygon_rpc_url: str = ""
    relay_address: str = ""
    ctf_address: str = ""
    axelar_gateway_id: str = ""
    axelar_source_chain: str = ""
    relay_start_block: int = 0
    relay_log_range: int = 5_000
    keeper_evm_private_key: str | None = field(default=None, repr=False)
    keeper_stellar_secret: str | None = field(default=None, repr=False)
    keeper_state_path: str = "./keeper-state.json"
    keeper_alert_webhook: str | None = None
    keeper_condition_ids: tuple[str, ...] = ()
    keeper_close_buffer: int = 3_600
    keeper_refund_grace: int = 7 * 24 * 60 * 60
    keeper_min_close_delay: int = 24 * 60 * 60
    keeper_relay_gas_wei: int = 50_000_000_000_000_000
    keeper_interval: float = 30.0
    testnet_mirror: bool = False

    @classmethod
    def from_env(cls) -> "Settings":
        auth = os.getenv("MERCURY_AUTH", "").strip()
        if not auth:
            key = os.getenv("MERCURY_API_KEY", "").strip()
            auth = f"Bearer {key}" if key else ""
        origins = tuple(
            o.strip() for o in os.getenv("CORS_ORIGINS", "*").split(",") if o.strip()
        )
        source = os.getenv("EVENT_SOURCE", "soroban").strip().lower()
        if source not in {"soroban", "mercury"}:
            raise ValueError("EVENT_SOURCE must be 'soroban' or 'mercury'")
        page_limit = max(
            1,
            min(
                1000,
                int(
                    os.getenv(
                        "SOROBAN_PAGE_LIMIT",
                        os.getenv("MERCURY_PAGE_LIMIT", "200"),
                    )
                ),
            ),
        )
        return cls(
            database_url=os.getenv("DATABASE_URL", "sqlite:///./pm_indexer.db"),
            event_source=source,
            mercury_base_url=os.getenv(
                "MERCURY_BASE_URL", "https://testnet.mercurydata.app/rest"
            ).rstrip("/"),
            mercury_auth=auth,
            clob_contract_id=os.getenv("CLOB_CONTRACT_ID", "").strip(),
            page_limit=page_limit,
            poll_interval=max(1.0, float(os.getenv("POLL_INTERVAL_SECONDS", "3"))),
            start_cursor=max(0, int(os.getenv("MERCURY_START_CURSOR", "0"))),
            soroban_start_ledger=max(
                0, int(os.getenv("SOROBAN_START_LEDGER", "0"))
            ),
            soroban_lookback_ledgers=max(
                1, int(os.getenv("SOROBAN_LOOKBACK_LEDGERS", "9000"))
            ),
            soroban_max_pages=max(1, int(os.getenv("SOROBAN_MAX_PAGES", "100"))),
            webhook_secret=os.getenv("MERCURY_WEBHOOK_SECRET"),
            cors_origins=origins or ("*",),
            start_poller=_bool("START_POLLER", True),
            soroban_rpc_url=os.getenv(
                "SOROBAN_RPC_URL", "https://soroban-testnet.stellar.org"
            ).rstrip("/"),
            stellar_network_passphrase=os.getenv(
                "STELLAR_NETWORK_PASSPHRASE", "Test SDF Network ; September 2015"
            ),
            sync_lock_key=int(os.getenv("SYNC_LOCK_KEY", "0x53544152"), 0),
            enable_ledger_enrichment=_bool("LEDGER_ENRICHMENT", True),
            matcher_secret=os.getenv("MATCHER_SECRET", "").strip() or None,
            matcher_interval=max(
                1.0, float(os.getenv("MATCHER_INTERVAL_SECONDS", "5"))
            ),
            gamma_api_url=os.getenv(
                "GAMMA_API_URL", "https://gamma-api.polymarket.com"
            ).rstrip("/"),
            polygon_rpc_url=os.getenv("POLYGON_RPC_URL", "").strip(),
            relay_address=os.getenv("RELAY_ADDRESS", "").strip(),
            ctf_address=os.getenv("CTF_ADDRESS", "").strip(),
            axelar_gateway_id=os.getenv("AXELAR_GATEWAY_ID", "").strip(),
            axelar_source_chain=os.getenv(
                "AXELAR_SOURCE_CHAIN", "polygon-sepolia"
            ).strip(),
            relay_start_block=max(
                0, int(os.getenv("RELAY_START_BLOCK", "0"))
            ),
            relay_log_range=max(
                1, int(os.getenv("RELAY_LOG_RANGE", "5000"))
            ),
            keeper_evm_private_key=(
                os.getenv("KEEPER_EVM_PRIVATE_KEY", "").strip()
                or os.getenv("EVM_PRIVATE_KEY", "").strip()
                or None
            ),
            keeper_stellar_secret=(
                os.getenv("KEEPER_STELLAR_SECRET", "").strip()
                or os.getenv("STELLAR_SECRET", "").strip()
                or None
            ),
            keeper_state_path=os.getenv("KEEPER_STATE_PATH", "./keeper-state.json").strip(),
            keeper_alert_webhook=os.getenv("KEEPER_ALERT_WEBHOOK", "").strip() or None,
            keeper_condition_ids=tuple(
                c.strip()
                for c in os.getenv("KEEPER_CONDITION_IDS", "").split(",")
                if c.strip()
            ),
            keeper_close_buffer=max(
                0, int(os.getenv("KEEPER_CLOSE_BUFFER_SECONDS", "3600"))
            ),
            keeper_refund_grace=max(
                1, int(os.getenv("KEEPER_REFUND_GRACE_SECONDS", "604800"))
            ),
            keeper_min_close_delay=max(
                1, int(os.getenv("KEEPER_MIN_CLOSE_DELAY_SECONDS", "86400"))
            ),
            keeper_relay_gas_wei=max(
                0, int(os.getenv("KEEPER_RELAY_GAS_WEI", "50000000000000000"))
            ),
            keeper_interval=max(
                1.0, float(os.getenv("KEEPER_INTERVAL_SECONDS", "30"))
            ),
            testnet_mirror=_bool("TESTNET_MIRROR", False),
        )

    def require_sync_config(self) -> None:
        missing = []
        if not self.clob_contract_id:
            missing.append("CLOB_CONTRACT_ID")
        if self.event_source == "soroban":
            if not self.soroban_rpc_url:
                missing.append("SOROBAN_RPC_URL")
        elif not self.mercury_auth:
            missing.append("MERCURY_AUTH")
        if missing:
            raise RuntimeError(f"missing indexer config: {', '.join(missing)}")

    def require_match_config(self) -> None:
        missing = []
        if not self.clob_contract_id:
            missing.append("CLOB_CONTRACT_ID")
        if not self.soroban_rpc_url:
            missing.append("SOROBAN_RPC_URL")
        if not self.matcher_secret:
            missing.append("MATCHER_SECRET")
        if missing:
            raise RuntimeError(f"missing matcher config: {', '.join(missing)}")

    def require_reconcile_config(self) -> None:
        missing = []
        if not self.clob_contract_id:
            missing.append("CLOB_CONTRACT_ID")
        if not self.soroban_rpc_url:
            missing.append("SOROBAN_RPC_URL")
        if missing:
            raise RuntimeError(f"missing reconciler config: {', '.join(missing)}")

    def require_testnet_mirror_safe(self) -> None:
        if (
            self.testnet_mirror
            and self.ctf_address.lower() == POLYMARKET_MAINNET_CTF
        ):
            raise RuntimeError(
                "TESTNET_MIRROR cannot be enabled with the Polymarket mainnet CTF"
            )

    def require_keeper_config(self) -> None:
        self.require_testnet_mirror_safe()
        missing = []
        for name, value in (
            ("CLOB_CONTRACT_ID", self.clob_contract_id),
            ("SOROBAN_RPC_URL", self.soroban_rpc_url),
            ("POLYGON_RPC_URL", self.polygon_rpc_url),
            ("RELAY_ADDRESS", self.relay_address),
            ("CTF_ADDRESS", self.ctf_address),
            ("AXELAR_GATEWAY_ID", self.axelar_gateway_id),
            ("AXELAR_SOURCE_CHAIN", self.axelar_source_chain),
            ("KEEPER_EVM_PRIVATE_KEY", self.keeper_evm_private_key),
            ("KEEPER_STELLAR_SECRET", self.keeper_stellar_secret),
        ):
            if not value:
                missing.append(name)
        if missing:
            raise RuntimeError(f"missing keeper config: {', '.join(missing)}")
        if self.keeper_refund_grace != 7 * 24 * 60 * 60:
            raise RuntimeError("KEEPER_REFUND_GRACE_SECONDS must be exactly 7 days")
        if self.keeper_min_close_delay < 24 * 60 * 60:
            raise RuntimeError("KEEPER_MIN_CLOSE_DELAY_SECONDS must be at least 24 hours")
