//! Finds a game running on this computer: a page that says in its manifest that it is one. Asked from here and not by a page,
//! as browsers don't let one from the web look around on the player's computer.
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

#[derive(Clone, PartialEq, Debug)]
pub struct Found {
    pub port: u16,
    pub name: String,
}

const WAIT: Duration = Duration::from_millis(500);
const MOST: u64 = 64 * 1024;

pub fn look(ports: &[u16]) -> Vec<Found> {
    ports.iter().filter_map(|&port| ask(port)).collect()
}

pub fn ask(port: u16) -> Option<Found> {
    // (Vite listens on whichever of the two "localhost" is first.)
    let addresses: [SocketAddr; 2] = [([127, 0, 0, 1], port).into(), ([0, 0, 0, 0, 0, 0, 0, 1u16], port).into()];
    addresses.iter().find_map(|at| {
        let name = game_name(&manifest(at, port)?)?;
        Some(Found { port, name })
    })
}

fn manifest(at: &SocketAddr, port: u16) -> Option<String> {
    let mut to = TcpStream::connect_timeout(at, WAIT).ok()?;
    to.set_read_timeout(Some(WAIT)).ok()?;
    to.set_write_timeout(Some(WAIT)).ok()?;
    write!(
        to,
        "GET /manifest.webmanifest HTTP/1.0\r\nHost: localhost:{port}\r\nConnection: close\r\n\r\n"
    )
    .ok()?;
    let mut said = Vec::new();
    // (What came before an error counts: some servers don't close.)
    let _ = to.take(MOST).read_to_end(&mut said);
    String::from_utf8(said).ok()
}

fn game_name(answer: &str) -> Option<String> {
    let (head, _) = answer.split_once("\r\n\r\n")?;
    if head.split(' ').nth(1) != Some("200") {
        return None;
    }
    let json = answer.get(answer.find('{')?..=answer.rfind('}')?)?;
    let it: serde_json::Value = serde_json::from_str(json).ok()?;
    let games = it["categories"].as_array()?.iter().any(|c| c == "games");
    let name = it["name"].as_str()?.trim();
    (games && !name.is_empty()).then(|| name.chars().take(40).collect())
}
