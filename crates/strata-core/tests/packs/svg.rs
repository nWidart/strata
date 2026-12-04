//! A tiny SVG rasterizer for strata's own pack icons (`presets/packs/*/icons/*.svg`), and a PNG
//! encoder, so `scripts/build-packs` needs no other dependency and its output is the same on
//! every machine. It reads the subset those icons use: `path` (every command but the smooth
//! quadratic's shorthand is not needed, so `M L H V C S Q A Z` and their relative forms),
//! `circle`, `ellipse`, `rect` (with `rx`), `line`, `polyline` and `polygon`; `fill` and
//! `stroke` as `#rrggbb` or `none`, `stroke-width`, round caps and joins (strokes are drawn as
//! the set of points within half the width of the outline, which is exactly a round cap and
//! join). Anything else is refused, so an icon never renders differently from what it says.

use std::collections::HashMap;

type Point = (f64, f64);

/// A flattened outline: points, and whether it closes.
struct Outline {
    points: Vec<Point>,
    closed: bool,
}

/// Samples per pixel along each axis.
const SAMPLES: usize = 8;

/// Renders an icon to RGBA pixels at `size` x `size`.
pub fn render(svg: &str, size: usize) -> Result<Vec<u8>, String> {
    let root = tags(svg)
        .into_iter()
        .find(|(name, _)| name == "svg")
        .ok_or("no <svg> element")?
        .1;
    let view: Vec<f64> = numbers(root.get("viewBox").ok_or("no viewBox")?)?;
    let [vx, vy, vw, vh] = view[..] else {
        return Err("a viewBox has four numbers".into());
    };
    let scale = (vw / size as f64, vh / size as f64);
    let mut pixels = vec![0f64; size * size * 4]; // premultiplied RGBA, 0..1
    for (name, attrs) in tags(svg) {
        if name == "svg" {
            continue;
        }
        let get = |key: &str| attrs.get(key).or_else(|| root.get(key)).map(String::as_str);
        let outlines = outlines(&name, &attrs)?;
        let fill = paint(get("fill").unwrap_or("#000000"))?;
        let stroke = paint(get("stroke").unwrap_or("none"))?;
        let width: f64 = get("stroke-width")
            .unwrap_or("1")
            .parse()
            .map_err(|_| "a bad stroke-width")?;
        for (colour, mode) in [(fill, Mode::Fill), (stroke, Mode::Stroke(width / 2.0))] {
            let Some(colour) = colour else { continue };
            let cover = coverage(&outlines, mode, size, (vx, vy), scale);
            for (i, c) in cover.into_iter().enumerate() {
                if c <= 0.0 {
                    continue;
                }
                let px = &mut pixels[i * 4..i * 4 + 4];
                for k in 0..3 {
                    px[k] = colour[k] * c + px[k] * (1.0 - c);
                }
                px[3] = c + px[3] * (1.0 - c);
            }
        }
    }
    // Un-premultiply into 8-bit RGBA.
    Ok(pixels
        .chunks(4)
        .flat_map(|p| {
            let a = p[3];
            let ch = |v: f64| {
                if a > 0.0 {
                    (v / a * 255.0).round().clamp(0.0, 255.0) as u8
                } else {
                    0
                }
            };
            [
                ch(p[0]),
                ch(p[1]),
                ch(p[2]),
                (a * 255.0).round().clamp(0.0, 255.0) as u8,
            ]
        })
        .collect())
}

#[derive(Clone, Copy)]
enum Mode {
    Fill,
    /// Half the stroke width.
    Stroke(f64),
}

fn paint(v: &str) -> Result<Option<[f64; 3]>, String> {
    if v == "none" {
        return Ok(None);
    }
    let hex = v
        .strip_prefix('#')
        .filter(|h| h.len() == 6 && h.chars().all(|c| c.is_ascii_hexdigit()))
        .ok_or(format!("colour {v}: use #rrggbb"))?;
    let c = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).unwrap_or(0) as f64 / 255.0;
    Ok(Some([c(0), c(2), c(4)]))
}

/// The fraction of each pixel the outlines cover, sampled `SAMPLES` x `SAMPLES` per pixel.
fn coverage(
    outlines: &[Outline],
    mode: Mode,
    size: usize,
    origin: Point,
    scale: Point,
) -> Vec<f64> {
    let segments: Vec<(Point, Point)> = outlines
        .iter()
        .flat_map(|o| {
            let n = o.points.len();
            let closing = (o.closed || matches!(mode, Mode::Fill)) && n > 1;
            (0..n.saturating_sub(1))
                .map(move |i| (o.points[i], o.points[i + 1]))
                .chain(closing.then(|| (o.points[n - 1], o.points[0])))
        })
        .collect();
    let mut out = vec![0.0; size * size];
    let step = 1.0 / SAMPLES as f64;
    for py in 0..size {
        for px in 0..size {
            let mut hits = 0;
            for sy in 0..SAMPLES {
                for sx in 0..SAMPLES {
                    let x = origin.0 + (px as f64 + (sx as f64 + 0.5) * step) * scale.0;
                    let y = origin.1 + (py as f64 + (sy as f64 + 0.5) * step) * scale.1;
                    let inside = match mode {
                        Mode::Fill => winding(&segments, (x, y)) != 0,
                        Mode::Stroke(r) => {
                            segments.iter().any(|&(a, b)| distance(a, b, (x, y)) <= r)
                        }
                    };
                    hits += usize::from(inside);
                }
            }
            out[py * size + px] = hits as f64 / (SAMPLES * SAMPLES) as f64;
        }
    }
    out
}

/// The non-zero winding number of `p`.
fn winding(segments: &[(Point, Point)], p: Point) -> i32 {
    let mut w = 0;
    for &((x0, y0), (x1, y1)) in segments {
        if (y0 <= p.1) != (y1 <= p.1) {
            let x = x0 + (p.1 - y0) / (y1 - y0) * (x1 - x0);
            if x > p.0 {
                w += if y1 > y0 { 1 } else { -1 };
            }
        }
    }
    w
}

fn distance(a: Point, b: Point, p: Point) -> f64 {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let len = dx * dx + dy * dy;
    let t = if len == 0.0 {
        0.0
    } else {
        (((p.0 - a.0) * dx + (p.1 - a.1) * dy) / len).clamp(0.0, 1.0)
    };
    ((a.0 + t * dx - p.0).powi(2) + (a.1 + t * dy - p.1).powi(2)).sqrt()
}

/// The elements of the document, in order: name and attributes.
fn tags(svg: &str) -> Vec<(String, HashMap<String, String>)> {
    let mut out = Vec::new();
    let mut rest = svg;
    while let Some(start) = rest.find('<') {
        let end = rest[start..].find('>').map_or(rest.len(), |e| start + e);
        let tag = &rest[start + 1..end];
        rest = &rest[(end + 1).min(rest.len())..];
        if tag.starts_with('/') || tag.starts_with('?') || tag.starts_with('!') {
            continue;
        }
        let tag = tag.trim_end_matches('/');
        let name: String = tag.chars().take_while(|c| !c.is_whitespace()).collect();
        let mut attrs = HashMap::new();
        let mut a = &tag[name.len()..];
        while let Some(eq) = a.find('=') {
            let key = a[..eq].trim().to_string();
            let q = a[eq + 1..].trim_start();
            let quote = q.chars().next().unwrap_or('"');
            let body = &q[1..];
            let close = body.find(quote).unwrap_or(body.len());
            attrs.insert(key, body[..close].to_string());
            a = &body[(close + 1).min(body.len())..];
        }
        out.push((name, attrs));
    }
    out
}

fn numbers(s: &str) -> Result<Vec<f64>, String> {
    Tokens::new(s)
        .map(|t| match t {
            Token::Number(n) => Ok(n),
            Token::Command(c) => Err(format!("unexpected {c}")),
        })
        .collect()
}

fn attr_f(attrs: &HashMap<String, String>, key: &str) -> Result<f64, String> {
    attrs.get(key).map_or(Ok(0.0), |v| {
        v.parse().map_err(|_| format!("{key}={v} is not a number"))
    })
}

/// An element's outlines, flattened.
fn outlines(name: &str, a: &HashMap<String, String>) -> Result<Vec<Outline>, String> {
    let f = |k| attr_f(a, k);
    Ok(match name {
        "path" => path(a.get("d").ok_or("a path without d")?)?,
        "circle" => vec![ellipse((f("cx")?, f("cy")?), f("r")?, f("r")?)],
        "ellipse" => vec![ellipse((f("cx")?, f("cy")?), f("rx")?, f("ry")?)],
        "rect" => {
            let (x, y, w, h) = (f("x")?, f("y")?, f("width")?, f("height")?);
            let r = f("rx")?.min(w / 2.0).min(h / 2.0);
            let d = format!(
                "M{} {y}H{}A{r} {r} 0 0 1 {} {}V{}A{r} {r} 0 0 1 {} {}H{}A{r} {r} 0 0 1 {x} {}V{}A{r} {r} 0 0 1 {} {y}Z",
                x + r,
                x + w - r,
                x + w,
                y + r,
                y + h - r,
                x + w - r,
                y + h,
                x + r,
                y + h - r,
                y + r,
                x + r
            );
            path(&d)?
        }
        "line" => vec![Outline {
            points: vec![(f("x1")?, f("y1")?), (f("x2")?, f("y2")?)],
            closed: false,
        }],
        "polyline" | "polygon" => {
            let n = numbers(a.get("points").ok_or("no points")?)?;
            vec![Outline {
                points: n.chunks(2).map(|c| (c[0], c[1])).collect(),
                closed: name == "polygon",
            }]
        }
        other => return Err(format!("<{other}> is not supported")),
    })
}

fn ellipse(c: Point, rx: f64, ry: f64) -> Outline {
    let n = 96;
    let points = (0..n)
        .map(|i| {
            let t = i as f64 / n as f64 * std::f64::consts::TAU;
            (c.0 + rx * t.cos(), c.1 + ry * t.sin())
        })
        .collect();
    Outline {
        points,
        closed: true,
    }
}

enum Token {
    Command(char),
    Number(f64),
}

struct Tokens<'a> {
    s: &'a [u8],
    i: usize,
}

impl<'a> Tokens<'a> {
    fn new(s: &'a str) -> Tokens<'a> {
        Tokens {
            s: s.as_bytes(),
            i: 0,
        }
    }
}

impl Iterator for Tokens<'_> {
    type Item = Token;
    fn next(&mut self) -> Option<Token> {
        let s = self.s;
        while self.i < s.len() && (s[self.i].is_ascii_whitespace() || s[self.i] == b',') {
            self.i += 1;
        }
        let c = *s.get(self.i)?;
        if c.is_ascii_alphabetic() && c != b'e' && c != b'E' {
            self.i += 1;
            return Some(Token::Command(c as char));
        }
        let start = self.i;
        if c == b'-' || c == b'+' {
            self.i += 1;
        }
        let mut dot = false;
        while self.i < s.len() {
            match s[self.i] {
                b'0'..=b'9' => {}
                b'.' if !dot => dot = true,
                b'e' | b'E' => {
                    self.i += 1;
                    if matches!(s.get(self.i), Some(b'-' | b'+')) {
                        self.i += 1;
                    }
                    continue;
                }
                _ => break,
            }
            self.i += 1;
        }
        std::str::from_utf8(&s[start..self.i])
            .ok()?
            .parse()
            .ok()
            .map(Token::Number)
    }
}

/// Flattens a path's `d`.
fn path(d: &str) -> Result<Vec<Outline>, String> {
    let tokens: Vec<Token> = Tokens::new(d).collect();
    let mut out: Vec<Outline> = Vec::new();
    let mut cur: Option<Outline> = None;
    let (mut p, mut start): (Point, Point) = ((0.0, 0.0), (0.0, 0.0));
    // The last cubic's second control point, for S.
    let mut last_c: Option<Point> = None;
    let mut i = 0;
    let mut cmd = ' ';
    let nums = |i: &mut usize, n: usize| -> Result<Vec<f64>, String> {
        let mut v = Vec::with_capacity(n);
        for _ in 0..n {
            match tokens.get(*i) {
                Some(Token::Number(x)) => v.push(*x),
                _ => return Err(format!("path {d}: a command lacks numbers")),
            }
            *i += 1;
        }
        Ok(v)
    };
    while i < tokens.len() {
        if let Token::Command(c) = tokens[i] {
            cmd = c;
            i += 1;
        }
        let rel = cmd.is_ascii_lowercase();
        let at = |x: f64, y: f64| if rel { (p.0 + x, p.1 + y) } else { (x, y) };
        let line_to = |cur: &mut Option<Outline>, q: Point| {
            cur.get_or_insert_with(|| Outline {
                points: vec![p],
                closed: false,
            })
            .points
            .push(q);
        };
        let mut next_c = None;
        match cmd.to_ascii_uppercase() {
            'M' => {
                let v = nums(&mut i, 2)?;
                if let Some(o) = cur.take() {
                    out.push(o);
                }
                p = at(v[0], v[1]);
                start = p;
                cur = Some(Outline {
                    points: vec![p],
                    closed: false,
                });
                // Further pairs are lines.
                cmd = if rel { 'l' } else { 'L' };
            }
            'L' => {
                let v = nums(&mut i, 2)?;
                let q = at(v[0], v[1]);
                line_to(&mut cur, q);
                p = q;
            }
            'H' => {
                let v = nums(&mut i, 1)?;
                let q = (if rel { p.0 + v[0] } else { v[0] }, p.1);
                line_to(&mut cur, q);
                p = q;
            }
            'V' => {
                let v = nums(&mut i, 1)?;
                let q = (p.0, if rel { p.1 + v[0] } else { v[0] });
                line_to(&mut cur, q);
                p = q;
            }
            'C' | 'S' | 'Q' => {
                let upper = cmd.to_ascii_uppercase();
                let (c1, c2, q) = match upper {
                    'C' => {
                        let v = nums(&mut i, 6)?;
                        (at(v[0], v[1]), at(v[2], v[3]), at(v[4], v[5]))
                    }
                    'S' => {
                        let v = nums(&mut i, 4)?;
                        let c1 = last_c.map_or(p, |c| (2.0 * p.0 - c.0, 2.0 * p.1 - c.1));
                        (c1, at(v[0], v[1]), at(v[2], v[3]))
                    }
                    _ => {
                        let v = nums(&mut i, 4)?;
                        let c = at(v[0], v[1]);
                        let q = at(v[2], v[3]);
                        // A quadratic as a cubic.
                        (
                            (p.0 + 2.0 / 3.0 * (c.0 - p.0), p.1 + 2.0 / 3.0 * (c.1 - p.1)),
                            (q.0 + 2.0 / 3.0 * (c.0 - q.0), q.1 + 2.0 / 3.0 * (c.1 - q.1)),
                            q,
                        )
                    }
                };
                let n = 24;
                for k in 1..=n {
                    let t = k as f64 / n as f64;
                    let u = 1.0 - t;
                    let b = |a: f64, b: f64, c: f64, d: f64| {
                        u * u * u * a + 3.0 * u * u * t * b + 3.0 * u * t * t * c + t * t * t * d
                    };
                    line_to(&mut cur, (b(p.0, c1.0, c2.0, q.0), b(p.1, c1.1, c2.1, q.1)));
                }
                if upper != 'Q' {
                    next_c = Some(c2);
                }
                p = q;
            }
            'A' => {
                let v = nums(&mut i, 7)?;
                let q = at(v[5], v[6]);
                for pt in arc(p, v[0], v[1], v[2], v[3] != 0.0, v[4] != 0.0, q) {
                    line_to(&mut cur, pt);
                }
                p = q;
            }
            'Z' => {
                if let Some(mut o) = cur.take() {
                    o.closed = true;
                    out.push(o);
                }
                p = start;
            }
            other => return Err(format!("path command {other} is not supported")),
        }
        last_c = next_c;
    }
    out.extend(cur);
    Ok(out)
}

/// Points along an SVG arc from `p` to `q` (SVG 1.1, F.6.5), ending at `q`.
fn arc(
    p: Point,
    rx: f64,
    ry: f64,
    rotation: f64,
    large: bool,
    sweep: bool,
    q: Point,
) -> Vec<Point> {
    let (mut rx, mut ry) = (rx.abs(), ry.abs());
    if rx == 0.0 || ry == 0.0 || p == q {
        return vec![q];
    }
    let phi = rotation.to_radians();
    let (cos, sin) = (phi.cos(), phi.sin());
    let (dx, dy) = ((p.0 - q.0) / 2.0, (p.1 - q.1) / 2.0);
    let (x1, y1) = (cos * dx + sin * dy, -sin * dx + cos * dy);
    let lambda = x1 * x1 / (rx * rx) + y1 * y1 / (ry * ry);
    if lambda > 1.0 {
        rx *= lambda.sqrt();
        ry *= lambda.sqrt();
    }
    let num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
    let den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
    let mut k = (num / den).max(0.0).sqrt();
    if large == sweep {
        k = -k;
    }
    let (cx1, cy1) = (k * rx * y1 / ry, -k * ry * x1 / rx);
    let (cx, cy) = (
        cos * cx1 - sin * cy1 + (p.0 + q.0) / 2.0,
        sin * cx1 + cos * cy1 + (p.1 + q.1) / 2.0,
    );
    let angle = |ux: f64, uy: f64, vx: f64, vy: f64| (ux * vy - uy * vx).atan2(ux * vx + uy * vy);
    let (ux, uy) = ((x1 - cx1) / rx, (y1 - cy1) / ry);
    let (vx, vy) = ((-x1 - cx1) / rx, (-y1 - cy1) / ry);
    let theta = angle(1.0, 0.0, ux, uy);
    let mut delta = angle(ux, uy, vx, vy);
    if !sweep && delta > 0.0 {
        delta -= std::f64::consts::TAU;
    } else if sweep && delta < 0.0 {
        delta += std::f64::consts::TAU;
    }
    let n = ((delta.abs() / std::f64::consts::TAU * 96.0).ceil() as usize).max(4);
    let mut out: Vec<Point> = (1..n)
        .map(|k| {
            let t = theta + delta * k as f64 / n as f64;
            let (ex, ey) = (rx * t.cos(), ry * t.sin());
            (cos * ex - sin * ey + cx, sin * ex + cos * ey + cy)
        })
        .collect();
    out.push(q);
    out
}

/// A PNG file of RGBA pixels: 8-bit, no interlacing, filter 0, deflated at level 9.
pub fn png(rgba: &[u8], width: usize, height: usize) -> Vec<u8> {
    let mut raw = Vec::with_capacity((width * 4 + 1) * height);
    for row in rgba.chunks(width * 4) {
        raw.push(0);
        raw.extend_from_slice(row);
    }
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut chunk = |kind: &[u8], data: &[u8]| {
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        let mut body = kind.to_vec();
        body.extend_from_slice(data);
        out.extend_from_slice(&body);
        out.extend_from_slice(&strata_core::archive::crc32(&body).to_be_bytes());
    };
    let mut ihdr = Vec::new();
    ihdr.extend_from_slice(&(width as u32).to_be_bytes());
    ihdr.extend_from_slice(&(height as u32).to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    chunk(b"IHDR", &ihdr);
    chunk(
        b"IDAT",
        &miniz_oxide::deflate::compress_to_vec_zlib(&raw, 9),
    );
    chunk(b"IEND", &[]);
    out
}
