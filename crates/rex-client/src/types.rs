//! The JSON shapes a Rex server sends in its views and events (API
//! revision 31), as far as this client reads them. Unknown fields are ignored.

use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
pub struct SessionEntry {
    pub session_id: String,
    #[serde(default)]
    pub label: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct View {
    #[serde(default)]
    pub revision: u64,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub active_window_id: Option<String>,
    #[serde(default)]
    pub windows: Vec<Window>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Window {
    #[serde(default)]
    pub window_id: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub focused_block_id: Option<String>,
    #[serde(default)]
    pub zoomed_block_id: Option<String>,
    #[serde(default)]
    pub tiled_zoomed_block_id: Option<String>,
    #[serde(default)]
    pub layers: Vec<Layer>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Layer {
    #[serde(default)]
    pub layer_id: Option<String>,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub state: Option<String>,
    #[serde(default)]
    pub layout: Option<LayoutNode>,
    #[serde(default)]
    pub blocks: Vec<BlockRef>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct LayoutNode {
    #[serde(default)]
    pub block_id: Option<String>,
    #[serde(default)]
    pub split: Option<SplitNode>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct SplitNode {
    #[serde(default)]
    pub split_id: Option<String>,
    #[serde(default)]
    pub direction: String,
    #[serde(default)]
    pub ratio: f64,
    pub before: Box<LayoutNode>,
    pub after: Box<LayoutNode>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct BlockRef {
    #[serde(default)]
    pub block_id: Option<String>,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub creator_name: Option<String>,
    #[serde(default)]
    pub flavor: Option<String>,
    #[serde(default)]
    pub owner: Option<String>,
}
