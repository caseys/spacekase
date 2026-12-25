//! The door by which friends come into a world of one's own, with no server in between (src/online/door.ts). One port of this
//! computer, which the router is asked to let through, and an invite that says where it is and holds a key. By TCP the two games find
//! each other: nobody without the key is answered, and all of it is encrypted (Noise). By UDP come the lines between them (WebRTC,
//! encrypted by the web view itself): what comes in for one the game has told of is handed to the web view. The game inside runs
//! anybody's mods, so a door opens only when the player says yes to the app itself, and it closes by itself.
use std::collections::{HashMap, VecDeque};
use std::io::{self, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Shutdown, SocketAddr, SocketAddrV4, TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU32, Ordering};
use std::sync::mpsc::channel;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use igd_next::{Gateway, PortMappingProtocol, SearchOptions};
use rfd::{AsyncMessageDialog, MessageButtons, MessageDialogResult};
use serde_json::{Value, json};
use snow::StatelessTransportState;
use tauri::http::{Request, Response};
use tauri::{AppHandle, Manager, async_runtime};

use crate::account::{is_ours, plain, said};
use crate::{inside, window};

/// Under this the game inside asks.
pub const ASKED: &str = "/door/";
const NOISE: &str = "Noise_NNpsk0_25519_ChaChaPoly_BLAKE2s";
/// The first byte of an invite. After it: the address outside (none: 0.0.0.0) and at home, the port, and the key.
const KIND: u8 = 1;
/// The same, made by whoever wants to come in, for the one who has the world: their router said no.
const BACK: u8 = 2;
const INVITE: usize = 1 + 4 + 4 + 2 + 16;
/// Bytes of one message, and how many somebody may send at once and a second (as VISIT in visitWire.ts, and more).
const MESSAGE: usize = 48_000;
const BURST: f64 = 120.0;
const RATE: f64 = 20.0;
/// Those who may be connected, and those not known yet.
const PIPES: usize = 12;
const KNOCKS: usize = 16;
const LINES: usize = 64;
const RELAYS: usize = 64;
/// Of one address: a home may have several friends in it.
const RELAYS_EACH: usize = 16;
const KNOCKS_EACH: usize = 3;
const PATIENCE: Duration = Duration::from_secs(8);
/// Nothing from the other side for so long, and it has gone (they ping every 25 s).
const SILENCE: Duration = Duration::from_secs(75);
/// No word from the game for so long, and the door closes.
const LEFT: Duration = Duration::from_secs(15 * 60);
/// And in any case after so long.
const LONGEST: Duration = Duration::from_secs(12 * 3600);
/// How long the router keeps it open without being asked again, s: it closes by itself if the app never gets to.
const LEASE: u32 = 3600;
const RENEW: Duration = Duration::from_secs(20 * 60);

#[derive(Default)]
pub struct Door {
    open: Mutex<Option<Arc<Open>>>,
    pipes: Mutex<HashMap<u32, Arc<Pipe>>>,
    next: AtomicU32,
    asking: AtomicBool,
    /// When the player last said no.
    refused: Mutex<Option<Instant>>,
    /// When somebody's door was tried last.
    tried: Mutex<VecDeque<Instant>>,
}
struct Open {
    kind: u8,
    key: [u8; 16],
    port: u16,
    outside: Ipv4Addr,
    home: Ipv4Addr,
    udp: UdpSocket,
    tcp: TcpListener,
    /// The lines the game waits at: the name that is in every first packet for one (ICE's ufrag), and the web view's ports for it.
    lines: Mutex<VecDeque<(String, Vec<u16>)>>,
    relays: Mutex<HashMap<SocketAddr, Arc<Relay>>>,
    /// Where those come from who haven't shown the key yet.
    knocks: Mutex<Vec<IpAddr>>,
    word: Mutex<Instant>,
    over: AtomicBool,
    router: Mutex<Option<Gateway>>,
}
/// A connection to another game.
struct Pipe {
    tcp: TcpStream,
    noise: StatelessTransportState,
    sent: Mutex<u64>,
    /// We went to their door: it ends with the page.
    went: bool,
}
/// Somebody's packets on their way to the web view and back.
struct Relay {
    name: String,
    /// Where it may be. (A web view that offers a line opens a port for each thing in it, and keeps one of them.)
    ports: Vec<u16>,
    /// The one that is alive (0: none has answered yet, as a web view does).
    now: AtomicU16,
    socket: UdpSocket,
    used: Mutex<Instant>,
}

fn door(app: &AppHandle) -> &Door {
    app.state::<Door>().inner()
}
fn no(why: &'static str) -> Response<Vec<u8>> {
    crate::account::refused(why)
}

pub fn answer(app: &AppHandle, asked: Request<Vec<u8>>) -> Response<Vec<u8>> {
    if !is_ours(app, &asked) || asked.method() != "POST" {
        return no("No");
    }
    if let Some(o) = &*door(app).open.lock().unwrap() {
        *o.word.lock().unwrap() = Instant::now();
    }
    let to = asked.uri().query().and_then(|q| q.strip_prefix("to=")).and_then(|n| n.parse::<u32>().ok());
    let pipe = || to.and_then(|n| door(app).pipes.lock().unwrap().get(&n).cloned());
    let body = asked.body().as_slice();
    let done = match asked.uri().path().strip_prefix(ASKED).unwrap_or_default() {
        "open" => open(app, if body == b"back" { BACK } else { KIND }).map(|o| state(app, &o)),
        "state" => Ok(door(app).open.lock().unwrap().clone().map_or(Value::Null, |o| state(app, &o))),
        "shut" => {
            shut(app);
            Ok(Value::Null)
        }
        "go" => std::str::from_utf8(body).map_err(|_| "No").and_then(|code| go(app, code)),
        "say" => match pipe() {
            Some(p) if body.len() <= MESSAGE => {
                if p.say(body).is_err() {
                    p.end();
                }
                Ok(Value::Null)
            }
            _ => Err("No"),
        },
        "drop" => {
            if let Some(p) = pipe() {
                p.end();
            }
            Ok(Value::Null)
        }
        "line" => line(app, body).ok_or("No").map(|()| Value::Null),
        _ => Err("No"),
    };
    match done {
        Ok(v) => said(&v).unwrap_or_else(|_| plain(500, Vec::new())),
        Err(why) => no(why),
    }
}

/// To the game inside, if it is there: an event on its window.
fn tell(app: &AppHandle, what: &Value) {
    if let Some(w) = window(app).filter(|w| w.url().is_ok_and(|at| inside::is(&at))) {
        let at = Value::from(inside::AT);
        let _ = w.eval(format!(
            r#"if (location.href.startsWith({at})) dispatchEvent(new CustomEvent("door", {{ detail: {what} }}));"#
        ));
    }
}

fn state(app: &AppHandle, o: &Open) -> Value {
    let mut all = vec![o.kind];
    all.extend(o.outside.octets());
    all.extend(o.home.octets());
    all.extend(o.port.to_be_bytes());
    all.extend(o.key);
    let at: Vec<String> = [o.home, o.outside].iter().filter(|a| !a.is_unspecified()).map(Ipv4Addr::to_string).collect();
    let there: Vec<u32> = door(app).pipes.lock().unwrap().iter().filter(|(_, p)| !p.went).map(|(n, _)| *n).collect();
    json!({ "back": o.kind == BACK, "code": URL_SAFE_NO_PAD.encode(all), "outside": !o.outside.is_unspecified(), "at": at, "port": o.port, "there": there })
}
fn read(code: &str) -> Option<([u8; 16], Vec<SocketAddrV4>)> {
    let all: [u8; INVITE] = URL_SAFE_NO_PAD.decode(code).ok()?.try_into().ok()?;
    let ip = |i: usize| Ipv4Addr::new(all[i], all[i + 1], all[i + 2], all[i + 3]);
    let port = u16::from_be_bytes([all[9], all[10]]);
    // An invite is made by somebody else: it leads to a computer on the internet or in the home, and not into this one.
    let mut at = Vec::new();
    if ip(5).is_private() {
        at.push(SocketAddrV4::new(ip(5), port));
    }
    if is_public(ip(1)) {
        at.push(SocketAddrV4::new(ip(1), port));
    }
    (matches!(all[0], KIND | BACK) && port >= 1024 && !at.is_empty()).then(|| (all[11..].try_into().expect("16 bytes"), at))
}
/// One that a link may bring.
pub fn is_invite(code: &str) -> bool {
    read(code).is_some() && URL_SAFE_NO_PAD.decode(code).is_ok_and(|c| c[0] == KIND)
}
fn is_public(a: Ipv4Addr) -> bool {
    let [x, y, ..] = a.octets();
    let shared = x == 100 && (64..128).contains(&y); // (one address for many homes)
    !(a.is_private() || a.is_loopback() || a.is_link_local() || a.is_multicast() || a.is_documentation() || shared || x == 0 || x >= 240)
}

// ---- Opening and closing ---------------------------------------------------------------------------------------------

fn open(app: &AppHandle, kind: u8) -> Result<Arc<Open>, &'static str> {
    let d = door(app);
    let is = d.open.lock().unwrap().clone();
    match is {
        Some(o) if o.kind == kind => return Ok(o),
        Some(_) => shut(app),
        None => {}
    }
    if d.refused.lock().unwrap().is_some_and(|t| t.elapsed() < Duration::from_secs(10)) || d.asking.swap(true, Ordering::Relaxed) {
        return Err("Wait");
    }
    let done = if may_open(app) { make(app, kind).ok_or("No door") } else { Err("Not now") };
    if matches!(done, Err("Not now")) {
        *d.refused.lock().unwrap() = Some(Instant::now());
    }
    if let Ok(o) = &done {
        *d.open.lock().unwrap() = Some(o.clone());
        let (a, b, c) = ((app.clone(), o.clone()), (app.clone(), o.clone()), (app.clone(), o.clone()));
        std::thread::spawn(move || keep(&a.0, &a.1));
        std::thread::spawn(move || packets(&b.0, &b.1));
        std::thread::spawn(move || knocks(&c.0, &c.1));
    }
    d.asking.store(false, Ordering::Relaxed);
    done
}
/// Asked by the app and not by the game: a mod could answer for the player there. Cancel comes first, so that the Return key, pressed
/// while playing, is no yes.
fn may_open(app: &AppHandle) -> bool {
    let Some(w) = window(app) else { return false };
    let yes = "Let Friends In";
    let how = async_runtime::block_on(
        AsyncMessageDialog::new()
            .set_parent(&w)
            .set_title("Let friends into your game?")
            .set_description(
                "Your router is asked to let them through to this app, until the visit is over. Whoever has the invite can come in, \
                 and can find out your internet address.",
            )
            .set_buttons(MessageButtons::OkCancelCustom("Cancel".into(), yes.into()))
            .show(),
    );
    how == MessageDialogResult::Custom(yes.into())
}

/// The computer's address at home. (Nothing is sent: it is only asked which way it would go.)
fn at_home() -> Option<Ipv4Addr> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("192.0.2.1:9").ok()?;
    match s.local_addr().ok()?.ip() {
        IpAddr::V4(a) if !a.is_loopback() && !a.is_unspecified() => Some(a),
        _ => None,
    }
}
fn make(app: &AppHandle, kind: u8) -> Option<Arc<Open>> {
    let home = at_home()?;
    let mut dice = [0u8; 16 + 2 * 8];
    getrandom::fill(&mut dice).ok()?;
    let (key, ports) = dice.split_at(16);
    // (Again and again: the first time a Mac asks the player about the local network, and hears nothing till they have answered.)
    let router = (0..4).find_map(|_| {
        let mut options = SearchOptions::default();
        options.bind_addr = SocketAddr::from((home, 0));
        options.timeout = Some(Duration::from_secs(4));
        igd_next::search_gateway(options).inspect_err(|e| eprintln!("No router: {e}")).ok()
    });
    let outside = router.as_ref().and_then(|r| match r.get_external_ip() {
        Ok(IpAddr::V4(a)) if is_public(a) => Some(a),
        _ => None,
    });
    let mut last = None;
    for two in ports.chunks(2) {
        // (Where computers look for a free port themselves.)
        let port = 49152 + u16::from_be_bytes([two[0], two[1]]) % 16000;
        let (Ok(udp), Ok(tcp)) = (UdpSocket::bind(("0.0.0.0", port)), TcpListener::bind(("0.0.0.0", port))) else { continue };
        let mut o = Open {
            kind,
            key: key.try_into().expect("16 bytes"),
            port,
            outside: Ipv4Addr::UNSPECIFIED,
            home,
            udp,
            tcp,
            lines: Mutex::default(),
            relays: Mutex::default(),
            knocks: Mutex::default(),
            word: Mutex::new(Instant::now()),
            over: AtomicBool::new(false),
            router: Mutex::default(),
        };
        let (Some(outside), Some(router)) = (outside, router.as_ref()) else { return Some(Arc::new(o)) };
        if ask(app, router, &o) {
            o.outside = outside;
            *o.router.lock().unwrap() = Some(router.clone());
            return Some(Arc::new(o));
        }
        last = Some(o);
    }
    last.map(Arc::new)
}
const BOTH: [PortMappingProtocol; 2] = [PortMappingProtocol::TCP, PortMappingProtocol::UDP];
/// The router lets through what comes for that port. (Some know no end to it: then it is until we say so.)
fn ask(app: &AppHandle, router: &Gateway, o: &Open) -> bool {
    let to = SocketAddr::from((o.home, o.port));
    let name = &app.package_info().name;
    let one = |p| router.add_port(p, o.port, to, LEASE, name).or_else(|_| router.add_port(p, o.port, to, 0, name));
    let all = BOTH.iter().all(|p| one(*p).inspect_err(|e| eprintln!("The router won't: {e}")).is_ok());
    if !all {
        close(router, o.port);
    }
    all
}
fn close(router: &Gateway, port: u16) {
    // (Both at once: the app may be closing.)
    std::thread::scope(|s| {
        for p in BOTH {
            s.spawn(move || router.remove_port(p, port).inspect_err(|e| eprintln!("The router still has it open: {e}")));
        }
    });
}
/// Nobody is let in any more, and whoever is there goes.
pub fn shut(app: &AppHandle) {
    let Some(o) = door(app).open.lock().unwrap().take() else { return };
    o.over.store(true, Ordering::Relaxed);
    for p in door(app).pipes.lock().unwrap().values().filter(|p| !p.went) {
        p.end();
    }
    let router = o.router.lock().unwrap().take();
    if let Some(r) = router {
        close(&r, o.port);
    }
}
/// The page has gone: so do the connections it made. Its door stays, for when it is there again.
pub fn page_left(app: &AppHandle) {
    for p in door(app).pipes.lock().unwrap().values().filter(|p| p.went) {
        p.end();
    }
}
fn keep(app: &AppHandle, o: &Open) {
    let since = Instant::now();
    let mut asked = since;
    while !o.over.load(Ordering::Relaxed) {
        std::thread::sleep(Duration::from_secs(1));
        if o.word.lock().unwrap().elapsed() > LEFT || since.elapsed() > LONGEST {
            return shut(app);
        }
        if asked.elapsed() > RENEW {
            asked = Instant::now();
            // (Held meanwhile: closed in between, it would be open again.)
            if let Some(r) = &*o.router.lock().unwrap() {
                ask(app, r, o);
            }
        }
    }
}

// ---- By TCP: the two games find each other ---------------------------------------------------------------------------

fn knocks(app: &AppHandle, o: &Arc<Open>) {
    let _ = o.tcp.set_nonblocking(true);
    while !o.over.load(Ordering::Relaxed) {
        let Ok((tcp, from)) = o.tcp.accept() else {
            std::thread::sleep(Duration::from_millis(100));
            continue;
        };
        let from = from.ip();
        {
            let mut all = o.knocks.lock().unwrap();
            if all.len() >= KNOCKS || all.iter().filter(|a| **a == from).count() >= KNOCKS_EACH {
                continue;
            }
            all.push(from);
        }
        let (app, o) = (app.clone(), o.clone());
        std::thread::spawn(move || {
            let pipe = let_in(tcp, &o.key);
            {
                let mut all = o.knocks.lock().unwrap();
                if let Some(i) = all.iter().position(|a| *a == from) {
                    all.swap_remove(i);
                }
            }
            if let Ok(p) = pipe {
                let _ = join(&app, p, Some(&o));
            }
        });
    }
}
fn bad<E>(_: E) -> io::Error {
    io::ErrorKind::InvalidData.into()
}
fn noise(key: &[u8; 16], first: bool) -> io::Result<snow::HandshakeState> {
    let mut long = [0; 32];
    long[..16].copy_from_slice(key);
    let b = snow::Builder::new(NOISE.parse().map_err(bad)?).psk(0, &long).map_err(bad)?;
    if first { b.build_initiator() } else { b.build_responder() }.map_err(bad)
}
/// Reads and writes within a time that is for all of it, so that nobody holds a place by being slow.
struct Until<'a>(&'a TcpStream, Instant);
impl Until<'_> {
    fn left(&self) -> io::Result<Duration> {
        self.1.checked_duration_since(Instant::now()).filter(|d| !d.is_zero()).ok_or(io::ErrorKind::TimedOut.into())
    }
}
impl Read for Until<'_> {
    fn read(&mut self, to: &mut [u8]) -> io::Result<usize> {
        self.0.set_read_timeout(Some(self.left()?))?;
        (&mut &*self.0).read(to)
    }
}
fn put(mut to: &TcpStream, body: &[u8]) -> io::Result<()> {
    let mut all = u16::try_from(body.len()).map_err(bad)?.to_be_bytes().to_vec();
    all.extend(body);
    to.write_all(&all)
}
fn take(from: &mut impl Read, most: usize) -> io::Result<Vec<u8>> {
    let mut len = [0; 2];
    from.read_exact(&mut len)?;
    let len = u16::from_be_bytes(len) as usize;
    if len > most {
        return Err(bad(()));
    }
    let mut all = vec![0; len];
    from.read_exact(&mut all)?;
    Ok(all)
}
/// Whoever hasn't the key gets no answer at all.
fn let_in(tcp: TcpStream, key: &[u8; 16]) -> io::Result<Pipe> {
    prepare(&tcp)?;
    let mut n = noise(key, false)?;
    let mut buf = [0; 256];
    let mut from = Until(&tcp, Instant::now() + PATIENCE);
    n.read_message(&take(&mut from, 256)?, &mut buf).map_err(bad)?;
    let len = n.write_message(&[], &mut buf).map_err(bad)?;
    put(&tcp, &buf[..len])?;
    let noise = n.into_stateless_transport_mode().map_err(bad)?;
    // Their first real message: what came before could be somebody else's, heard and said again.
    noise.read_message(0, &take(&mut from, 256)?, &mut buf).map_err(bad)?;
    Ok(Pipe { tcp, noise, sent: Mutex::new(0), went: false })
}
fn go_in(at: SocketAddrV4, key: &[u8; 16]) -> io::Result<Pipe> {
    let tcp = TcpStream::connect_timeout(&at.into(), PATIENCE)?;
    prepare(&tcp)?;
    let mut n = noise(key, true)?;
    let mut buf = [0; 256];
    let len = n.write_message(&[], &mut buf).map_err(bad)?;
    put(&tcp, &buf[..len])?;
    let mut from = Until(&tcp, Instant::now() + PATIENCE);
    n.read_message(&take(&mut from, 256)?, &mut buf).map_err(bad)?;
    let p = Pipe { noise: n.into_stateless_transport_mode().map_err(bad)?, tcp, sent: Mutex::new(0), went: true };
    p.say(&[])?;
    Ok(p)
}
fn prepare(tcp: &TcpStream) -> io::Result<()> {
    tcp.set_nonblocking(false)?;
    tcp.set_nodelay(true)?;
    tcp.set_write_timeout(Some(PATIENCE))
}
impl Pipe {
    fn say(&self, what: &[u8]) -> io::Result<()> {
        let mut sent = self.sent.lock().unwrap();
        let mut buf = vec![0; what.len() + 16];
        let len = self.noise.write_message(*sent, what, &mut buf).map_err(bad)?;
        *sent += 1;
        put(&self.tcp, &buf[..len])
    }
    fn end(&self) {
        let _ = self.tcp.shutdown(Shutdown::Both);
    }
}
/// The connection is there: the game is told of it, and of all that comes by it. o: they came to our door.
fn join(app: &AppHandle, p: Pipe, o: Option<&Open>) -> Option<u32> {
    let d = door(app);
    let n = d.next.fetch_add(1, Ordering::Relaxed) + 1;
    let p = Arc::new(p);
    {
        let mut all = d.pipes.lock().unwrap();
        // (shut() marks it first and then ends those who are there: nobody slips in between.)
        if all.len() >= PIPES || o.is_some_and(|o| o.over.load(Ordering::Relaxed)) {
            p.end();
            return None;
        }
        all.insert(n, p.clone());
    }
    if o.is_some() {
        tell(app, &json!({ "k": "came", "n": n }));
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let _ = p.tcp.set_read_timeout(Some(SILENCE));
        let _ = hear(&app, &p, n);
        p.end();
        door(&app).pipes.lock().unwrap().remove(&n);
        tell(&app, &json!({ "k": "went", "n": n }));
    });
    Some(n)
}
fn hear(app: &AppHandle, p: &Pipe, n: u32) -> io::Result<()> {
    let (mut left, mut since) = (BURST, Instant::now());
    // (The first was the greeting.)
    for nonce in u64::from(!p.went).. {
        let got = take(&mut &p.tcp, MESSAGE + 16)?;
        let mut text = vec![0; got.len()];
        let len = p.noise.read_message(nonce, &got, &mut text).map_err(bad)?;
        text.truncate(len);
        left = BURST.min(left + since.elapsed().as_secs_f64() * RATE) - 1.0;
        since = Instant::now();
        if left < 0.0 {
            std::thread::sleep(Duration::from_secs_f64(1.0 / RATE)); // (they have to wait, then)
        }
        tell(app, &json!({ "k": "said", "n": n, "text": String::from_utf8(text).map_err(bad)? }));
    }
    Ok(())
}

/// To a friend's door, from outside or at home, whichever opens.
fn go(app: &AppHandle, code: &str) -> Result<Value, &'static str> {
    let (key, at) = read(code).ok_or("No")?;
    let since = Instant::now();
    {
        let mut tried = door(app).tried.lock().unwrap();
        tried.retain(|t| t.elapsed() < Duration::from_secs(60));
        if tried.len() >= 12 {
            return Err("Too often");
        }
        tried.push_back(since);
    }
    let (tell, told) = channel();
    for at in at {
        let tell = tell.clone();
        std::thread::spawn(move || {
            let _ = tell.send(go_in(at, &key).map(|p| (p, at)));
        });
    }
    drop(tell);
    let first = told.iter().flatten().next();
    let Some((p, at)) = first else {
        // Always as long: how soon it fails would tell a mod what there is in the home.
        std::thread::sleep((2 * PATIENCE).saturating_sub(since.elapsed()));
        return Err("Nobody there");
    };
    let n = join(app, p, None).ok_or("Nobody there")?;
    Ok(json!({ "n": n, "at": at.to_string() }))
}

// ---- By UDP: the lines -----------------------------------------------------------------------------------------------

/// The game waits for a line there: "ufrag port".
fn line(app: &AppHandle, body: &[u8]) -> Option<()> {
    let (name, port) = std::str::from_utf8(body).ok()?.split_once(' ')?;
    let port: u16 = port.parse().ok()?;
    let good = (4..=256).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/'));
    let o = door(app).open.lock().unwrap().clone()?;
    if !good || port < 1024 || port == o.port {
        return None;
    }
    let mut lines = o.lines.lock().unwrap();
    if let Some((_, ports)) = lines.iter_mut().find(|(n, _)| n == name) {
        if ports.len() < 8 && !ports.contains(&port) {
            ports.push(port);
        }
        return Some(());
    }
    if lines.len() >= LINES {
        lines.pop_front();
    }
    lines.push_back((name.to_owned(), vec![port]));
    Some(())
}

/// Of the packets by which lines find their way (STUN), and nothing else.
fn is_stun(p: &[u8]) -> bool {
    p.len() >= 20 && p[0] < 2 && p[4..8] == MAGIC && usize::from(u16::from_be_bytes([p[2], p[3]])) == p.len() - 20
}
/// What a STUN request says: for whom it is ("": it only asks what its own address is).
fn asks(p: &[u8]) -> Option<&str> {
    if !is_stun(p) || p[..2] != [0, 1] {
        return None;
    }
    let mut rest = &p[20..];
    while rest.len() >= 4 {
        let (kind, len) = (u16::from_be_bytes([rest[0], rest[1]]), usize::from(u16::from_be_bytes([rest[2], rest[3]])));
        let value = rest.get(4..4 + len)?;
        if kind == 6 {
            return Some(std::str::from_utf8(value).ok()?.split_once(':')?.0);
        }
        rest = rest.get(4 + len.next_multiple_of(4)..).unwrap_or_default();
    }
    Some("")
}
const MAGIC: [u8; 4] = [0x21, 0x12, 0xa4, 0x42];
fn your_address(asked: &[u8], from: SocketAddrV4) -> Vec<u8> {
    let mut a = vec![1, 1, 0, 12];
    a.extend(&asked[4..20]);
    a.extend([0, 0x20, 0, 8, 0, 1]);
    a.extend(from.port().to_be_bytes().iter().zip(MAGIC).map(|(b, m)| b ^ m));
    a.extend(from.ip().octets().iter().zip(MAGIC).map(|(b, m)| b ^ m));
    a
}

fn packets(app: &AppHandle, o: &Arc<Open>) {
    let _ = o.udp.set_read_timeout(Some(Duration::from_secs(1)));
    let mut buf = [0; 2048];
    while !o.over.load(Ordering::Relaxed) {
        let Ok((len, from)) = o.udp.recv_from(&mut buf) else { continue };
        let packet = &buf[..len];
        let mut relay = o.relays.lock().unwrap().get(&from).cloned();
        match asks(packet) {
            Some("") => {
                // Only for those who are here.
                let here = |p: &Arc<Pipe>| p.tcp.peer_addr().is_ok_and(|a| a.ip() == from.ip());
                if let SocketAddr::V4(at) = from
                    && door(app).pipes.lock().unwrap().values().any(here)
                {
                    let _ = o.udp.send_to(&your_address(packet, at), from);
                }
                continue;
            }
            Some(name) if relay.as_ref().is_none_or(|r| r.name != name) => relay = begin(o, name, from),
            _ => {}
        }
        if let Some(r) = relay {
            *r.used.lock().unwrap() = Instant::now();
            // What finds the way goes to all, as the web view may still change its mind; the rest to the one that is alive, and to none
            // before one has answered: a mod may have named a port of some other program.
            let now = r.now.load(Ordering::Relaxed);
            let finds = is_stun(packet);
            for port in r.ports.iter().filter(|p| finds || **p == now) {
                let _ = r.socket.send_to(packet, (o.home, *port));
            }
        }
    }
}
/// The first packet of a line that the game waits for.
fn begin(o: &Arc<Open>, name: &str, from: SocketAddr) -> Option<Arc<Relay>> {
    let ports = o.lines.lock().unwrap().iter().find(|(n, _)| n == name)?.1.clone();
    let socket = UdpSocket::bind((o.home, 0)).ok()?;
    socket.set_read_timeout(Some(Duration::from_secs(1))).ok()?;
    let r = Arc::new(Relay { name: name.to_owned(), ports, now: AtomicU16::new(0), socket, used: Mutex::new(Instant::now()) });
    {
        let mut all = o.relays.lock().unwrap();
        let theirs = all.keys().filter(|a| a.ip() == from.ip()).count();
        if (all.len() >= RELAYS || theirs >= RELAYS_EACH) && !all.contains_key(&from) {
            return None;
        }
        all.insert(from, r.clone());
    }
    let (o, mine) = (o.clone(), r.clone());
    std::thread::spawn(move || {
        let mut buf = [0; 2048];
        let mut answered = Vec::new();
        let mut heard = Instant::now();
        let is_on = || o.relays.lock().unwrap().get(&from).is_some_and(|r| Arc::ptr_eq(r, &mine));
        while !o.over.load(Ordering::Relaxed) && mine.used.lock().unwrap().elapsed() < Duration::from_secs(60) {
            let Ok((len, at)) = mine.socket.recv_from(&mut buf) else {
                if is_on() { continue } else { return }
            };
            if at.ip() != o.home || !mine.ports.contains(&at.port()) {
                continue;
            }
            let finds = is_stun(&buf[..len]);
            if finds && buf[..2] == [1, 1] && !answered.contains(&at.port()) {
                answered.push(at.port());
            }
            if !finds && !answered.contains(&at.port()) {
                continue;
            }
            // Several of its ports may answer. It is the one that it sends by itself, and until then, or if that falls silent, any.
            let now = mine.now.load(Ordering::Relaxed);
            if now == at.port() || !finds || (buf[..2] == [1, 1] && (now == 0 || heard.elapsed() > Duration::from_secs(1))) {
                mine.now.store(at.port(), Ordering::Relaxed);
                heard = Instant::now();
            }
            let _ = o.udp.send_to(&buf[..len], from);
        }
        if is_on() {
            o.relays.lock().unwrap().remove(&from);
        }
    });
    Some(r)
}
