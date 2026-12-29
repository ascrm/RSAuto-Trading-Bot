use serde::{Deserialize, Serialize};
use std::fmt;
use std::str::FromStr;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "UPPERCASE")]
pub enum RunMode {
    #[default]
    Paper,
    Testnet,
    Live,
}

impl RunMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Paper => "PAPER",
            Self::Testnet => "TESTNET",
            Self::Live => "LIVE",
        }
    }

    pub fn parse_lossy(s: &str) -> Self {
        match s.trim().to_ascii_uppercase().as_str() {
            "TESTNET" => Self::Testnet,
            "LIVE" => Self::Live,
            _ => Self::Paper,
        }
    }

    pub fn parse_strict(s: &str) -> Option<Self> {
        match s.trim().to_ascii_uppercase().as_str() {
            "PAPER" => Some(Self::Paper),
            "TESTNET" => Some(Self::Testnet),
            "LIVE" => Some(Self::Live),
            _ => None,
        }
    }
}

impl fmt::Display for RunMode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for RunMode {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::parse_strict(s).ok_or_else(|| format!("非法运行模式: {s}"))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum MarketType {
    Spot,
    #[default]
    Futures,
}

impl MarketType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Spot => "spot",
            Self::Futures => "futures",
        }
    }

    pub fn parse_lossy(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "spot" => Self::Spot,
            _ => Self::Futures,
        }
    }
}

impl fmt::Display for MarketType {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum PositionSide {
    Long,
    Short,
}

impl PositionSide {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Long => "LONG",
            Self::Short => "SHORT",
        }
    }

    pub fn opposite(self) -> Self {
        match self {
            Self::Long => Self::Short,
            Self::Short => Self::Long,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum OrderState {
    Pending,
    Open,
    Partial,
    Filled,
    Canceled,
    Failed,
}

impl OrderState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "PENDING",
            Self::Open => "OPEN",
            Self::Partial => "PARTIAL",
            Self::Filled => "FILLED",
            Self::Canceled => "CANCELED",
            Self::Failed => "FAILED",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TagColor {
    Blue,
    Green,
    Yellow,
    Red,
    Purple,
    Cyan,
    Slate,
}

impl TagColor {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Blue => "blue",
            Self::Green => "green",
            Self::Yellow => "yellow",
            Self::Red => "red",
            Self::Purple => "purple",
            Self::Cyan => "cyan",
            Self::Slate => "slate",
        }
    }

    pub fn parse_lossy(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "green" => Self::Green,
            "yellow" => Self::Yellow,
            "red" => Self::Red,
            "purple" => Self::Purple,
            "cyan" => Self::Cyan,
            "slate" => Self::Slate,
            _ => Self::Blue,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum DriftLevel {
    #[default]
    Normal,
    Warn,
    ReducedRisk,
    Paused,
}

impl DriftLevel {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Normal => "NORMAL",
            Self::Warn => "WARN",
            Self::ReducedRisk => "REDUCED_RISK",
            Self::Paused => "PAUSED",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum HoldoutStatus {
    Sealed,
    Unsealing,
    Consumed,
    ConsumedError,
}

impl HoldoutStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Sealed => "SEALED",
            Self::Unsealing => "UNSEALING",
            Self::Consumed => "CONSUMED",
            Self::ConsumedError => "CONSUMED_ERROR",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum SessionStatus {
    Running,
    GatePassed,
    GateFailed,
    Canceled,
    Failed,
    Promoted,
    HoldoutFailed,
}

impl SessionStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Running => "RUNNING",
            Self::GatePassed => "GATE_PASSED",
            Self::GateFailed => "GATE_FAILED",
            Self::Canceled => "CANCELED",
            Self::Failed => "FAILED",
            Self::Promoted => "PROMOTED",
            Self::HoldoutFailed => "HOLDOUT_FAILED",
        }
    }
}

pub const STRATEGY_S1_ID: &str = "s1_donchian";
pub const STRATEGY_S2_ID: &str = "s2_oi_funding";
pub const STRATEGY_S2_BOTH_ID: &str = "s2_both";
pub const STRATEGY_S2A_ID: &str = "s2a_squeeze_long";
pub const STRATEGY_S2B_ID: &str = "s2b_exhaustion_short";

pub const STRATEGY_S1_NAME: &str = "顺势突破追踪";
pub const STRATEGY_S2_NAME: &str = "主力资金异动";
pub const STRATEGY_S2A_NAME: &str = "主力资金异动 · 轧空做多";
pub const STRATEGY_S2B_NAME: &str = "主力资金异动 · 撤退做空";
