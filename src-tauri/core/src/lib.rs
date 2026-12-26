//! 나만의 파일 탐색기의 핵심.
//!
//! 화면과 상관없이 동작한다. 파일을 읽고 바꾸는 일은 모두 여기에 있고,
//! 운영체제마다 다른 부분은 `platform` 안에만 둔다.

pub mod archive;
pub mod clean;
pub mod connections;
pub mod error;
pub mod listing;
pub mod model;
pub mod ops;
pub mod paths;
pub mod per_window;
pub mod platform;
pub mod preview;
pub mod project;
pub mod recent;
pub mod search;
pub mod secret;
pub mod store;
pub mod survey;
pub mod tidy;
pub mod watch;
