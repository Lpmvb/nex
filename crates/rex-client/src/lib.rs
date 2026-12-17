//! A client for a Rex server's API: the control connection (`/api/control`,
//! `rex.control.v1`) for sessions, windows and blocks, and a block's data
//! connection (`/api/data`, `rex.data.terminal.v1`) for a terminal's stream.

pub mod adapter;
pub mod control;
pub mod data;
pub mod stream;
pub mod transport;
pub mod types;
