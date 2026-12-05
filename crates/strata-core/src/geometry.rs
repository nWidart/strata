//! How Archi places diagram objects and routes connections, so a view draws where Archi draws it.
//!
//! Everything here is ported from Archi (`archimatetool/archi`, `com.archimatetool.editor`) and
//! the Draw2d classes it builds on:
//!
//! - **Bounds** are relative to the parent object's top-left corner: a container's content pane
//!   (`AbstractContainerFigure.getMainFigure`) is laid out over the whole figure
//!   (`AbstractTextControlContainerFigure`'s `mainLocator`) with `useLocalCoordinates()`.
//! - **Default sizes**: a width or height of -1 takes the figure's preferred size for that
//!   dimension (Draw2d `XYLayout`): 120 × 55 for ArchiMate elements and view references
//!   (`IGraphicalObjectUIProvider.defaultSize`, preferences `DEFAULT_ARCHIMATE_FIGURE_*`),
//!   15 × 15 for a Junction, 400 × 140 for a Group and a Grouping, 185 × 80 for a Note, and
//!   55 × 55 for a Function or a Principle drawn as its alternate figure. A
//!   container grows to hold its children plus 10 px (`AbstractContainerFigure.getDefaultSize`).
//! - **Bendpoints** are Draw2d `RelativeBendpoint`s (`DiagramConnectionEditPart.refreshBendpoints`):
//!   bendpoint `i` of `n` has weight `w = (i + 1) / (n + 1)` and sits at
//!   `(1 - w) * (sourceRef + (startX, startY)) + w * (targetRef + (endX, endY))`, where the
//!   references are the centres of the source and target figures.
//! - **Anchors**: Archi's default (`USE_ORTHOGONAL_ANCHOR = true`) is `OrthogonalAnchor`, which
//!   keeps a line horizontal or vertical whenever the two ends overlap, and otherwise attaches
//!   at the side or corner facing the reference point. Rounded figures round off their corners:
//!   behaviour elements in box form (20 × 20, `RoundedRectangleFigureDelegate`), a Service's
//!   alternate figure (`ServiceFigureDelegate`: `min(height, width * 8 / 10)` × height) and a
//!   Value's (the whole bounds, an ellipse). An end on another
//!   connection uses `LineConnectionAnchor`: the midpoint of that connection's points.
//! - **Routing** is Draw2d's `BendpointConnectionRouter`: the source anchor aims at the first
//!   bendpoint (or the target's reference point), the target anchor at the last bendpoint.

use serde::{Deserialize, Serialize};

/// A point in absolute view coordinates.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

impl Point {
    pub fn new(x: f64, y: f64) -> Point {
        Point { x, y }
    }
}

/// A rectangle in absolute view coordinates.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Rect {
    pub fn new(x: f64, y: f64, width: f64, height: f64) -> Rect {
        Rect {
            x,
            y,
            width,
            height,
        }
    }

    pub fn right(&self) -> f64 {
        self.x + self.width
    }

    pub fn bottom(&self) -> f64 {
        self.y + self.height
    }

    /// Draw2d's `Rectangle.getCenter()`: integer halves.
    pub fn center(&self) -> Point {
        Point::new(
            self.x + (self.width / 2.0).floor(),
            self.y + (self.height / 2.0).floor(),
        )
    }

    /// The smallest rectangle holding all `points`.
    pub fn around(points: &[Point]) -> Rect {
        let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
        for p in points {
            x0 = x0.min(p.x);
            y0 = y0.min(p.y);
            x1 = x1.max(p.x);
            y1 = y1.max(p.y);
        }
        if points.is_empty() {
            return Rect::new(0.0, 0.0, 0.0, 0.0);
        }
        Rect::new(x0, y0, x1 - x0, y1 - y0)
    }

    pub fn union(&self, o: &Rect) -> Rect {
        let x = self.x.min(o.x);
        let y = self.y.min(o.y);
        Rect::new(
            x,
            y,
            self.right().max(o.right()) - x,
            self.bottom().max(o.bottom()) - y,
        )
    }
}

/// What a connection end is attached to.
#[derive(Debug, Clone, PartialEq)]
pub enum End {
    /// A diagram object, with the size of its rounded corners.
    Object { bounds: Rect, corner: Corner },
    /// Another connection, by its routed points.
    Line(Vec<Point>),
}

impl End {
    /// The anchor's reference point: the centre of the figure's bounds (`ChopboxAnchor`).
    pub fn reference(&self) -> Point {
        match self {
            End::Object { bounds, .. } => bounds.center(),
            End::Line(points) => Rect::around(points).center(),
        }
    }

    fn bounds(&self) -> Rect {
        match self {
            End::Object { bounds, .. } => *bounds,
            End::Line(points) => Rect::around(points),
        }
    }

    /// Where the connection meets this end, aiming at `reference`; `remote` is the other end.
    fn location(&self, reference: Point, remote: &End) -> Point {
        match self {
            End::Object { bounds, corner } => {
                orthogonal(*bounds, *corner, reference, remote.bounds())
            }
            End::Line(points) => midpoint(points),
        }
    }
}

/// Draw2d's `PointList.getMidpoint()`: the middle point of an odd list, else the middle of the
/// middle segment. Archi puts relationship labels and connection-to-connection anchors here.
pub fn midpoint(points: &[Point]) -> Point {
    let n = points.len();
    if n == 0 {
        return Point::new(0.0, 0.0);
    }
    if n.is_multiple_of(2) {
        let (a, b) = (points[n / 2 - 1], points[n / 2]);
        Point::new(((a.x + b.x) / 2.0).floor(), ((a.y + b.y) / 2.0).floor())
    } else {
        points[n / 2]
    }
}

/// Bendpoint `i` of `n`, from its offsets to the source and target reference points.
pub fn bendpoint(
    i: usize,
    n: usize,
    source: Point,
    target: Point,
    start: (i32, i32),
    end: (i32, i32),
) -> Point {
    let w = (i + 1) as f64 / (n + 1) as f64;
    let x = (source.x + start.0 as f64) * (1.0 - w) + w * (target.x + end.0 as f64);
    let y = (source.y + start.1 as f64) * (1.0 - w) + w * (target.y + end.1 as f64);
    // PrecisionPoint to Point: `PrecisionGeometry.doubleToInteger` floors.
    Point::new((x + 1e-9).floor(), (y + 1e-9).floor())
}

/// A bendpoint's stored form: `(startX, startY, endX, endY)`, see [`offsets`].
pub type Offsets = (i32, i32, i32, i32);

/// The stored form of a bendpoint at `p`, as Archi's `ManualBendpointEditPolicy` makes it:
/// `(startX, startY, endX, endY)`, its offsets from the source and target reference points.
/// [`bendpoint`] gives `p` back from them, whatever its index.
pub fn offsets(p: Point, source: Point, target: Point) -> Offsets {
    let (x, y) = (p.x.round(), p.y.round());
    (
        (x - source.x) as i32,
        (y - source.y) as i32,
        (x - target.x) as i32,
        (y - target.y) as i32,
    )
}

/// The points of a connection: source anchor, bendpoints, target anchor.
pub fn route(source: &End, target: &End, bendpoints: &[(i32, i32, i32, i32)]) -> Vec<Point> {
    let (sref, tref) = (source.reference(), target.reference());
    let n = bendpoints.len();
    let bends: Vec<Point> = bendpoints
        .iter()
        .enumerate()
        .map(|(i, &(sx, sy, ex, ey))| bendpoint(i, n, sref, tref, (sx, sy), (ex, ey)))
        .collect();
    let first = bends.first().copied().unwrap_or(tref);
    let last = bends.last().copied().unwrap_or(sref);
    let mut points = Vec::with_capacity(n + 2);
    points.push(source.location(first, target));
    points.extend(bends);
    points.push(target.location(last, source));
    points
}

/// The size of a figure's rounded corners (Draw2d's `Dimension`, as `OrthogonalAnchor`'s
/// `getCornerDimension` finds it): 0 × 0 for square corners.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Corner {
    pub width: f64,
    pub height: f64,
}

impl Corner {
    pub const SQUARE: Corner = Corner::new(0.0, 0.0);

    pub const fn new(width: f64, height: f64) -> Corner {
        Corner { width, height }
    }
}

/// `OrthogonalAnchor.getLocation`: where a connection meets `fig` when aiming at `reference`.
/// `remote` is the bounding box of the figure at the other end. Java's integer arithmetic is
/// kept: halves of the corner are floored, offsets along a corner truncated.
pub fn orthogonal(fig: Rect, corner: Corner, reference: Point, remote: Rect) -> Point {
    let mut r = reference;
    // Aiming at the centre of the remote figure (no bendpoints): aim at the middle of the
    // overlap instead, so overlapping figures get a straight horizontal or vertical line.
    let rc = remote.center();
    if (r.x - rc.x).abs() <= 2.5 && (r.y - rc.y).abs() <= 2.5 {
        r.x = ((remote.x.max(fig.x) + remote.right().min(fig.right())) / 2.0).floor();
        r.y = ((remote.y.max(fig.y) + remote.bottom().min(fig.bottom())) / 2.0).floor();
    }
    // `corner.width / 2` in Java's ints, and the exact half for the trigonometry.
    let (hw, hh) = ((corner.width / 2.0).floor(), (corner.height / 2.0).floor());
    let (ew, eh) = (corner.width / 2.0, corner.height / 2.0);
    #[derive(PartialEq, Clone, Copy)]
    enum Zone {
        Before,
        StartCorner,
        Middle,
        EndCorner,
        After,
    }
    let zone = |v: f64, lo: f64, hi: f64, half: f64| {
        if v < lo {
            Zone::Before
        } else if v < lo + half {
            Zone::StartCorner
        } else if v < hi - half {
            Zone::Middle
        } else if v < hi {
            Zone::EndCorner
        } else {
            Zone::After
        }
    };
    let zx = zone(r.x, fig.x, fig.right(), hw);
    let zy = zone(r.y, fig.y, fig.bottom(), hh);
    let cos45 = std::f64::consts::FRAC_PI_4.cos();
    let (c45x, c45y) = ((cos45 * ew).trunc(), (cos45 * eh).trunc());
    let (cl, cr, ct, cb) = (fig.x + hw, fig.right() - hw, fig.y + hh, fig.bottom() - hh);
    // Offsets along a rounded corner from its centre line (`cx` or `cy`, exact as in Archi).
    let along_x = |cx: f64| ((((cx - r.x) / ew).acos()).sin() * eh).trunc();
    let along_y = |cy: f64| ((((cy - r.y) / eh).asin()).cos() * ew).trunc();
    let (lx, rx, ty, by) = (fig.x + ew, fig.right() - ew, fig.y + eh, fig.bottom() - eh);
    use Zone::*;
    let (x, y) = match (zx, zy) {
        (Before, Before) => (cl - c45x, ct - c45y),
        (StartCorner, Before) => (r.x, ct - along_x(lx)),
        (Middle, Before) => (r.x, fig.y),
        (EndCorner, Before) => (r.x, ct - along_x(rx)),
        (After, Before) => (cr + c45x, ct - c45y),
        (Before, StartCorner) => (cl - along_y(ty), r.y),
        (After, StartCorner) => (cr + along_y(ty), r.y),
        (Before, Middle) => (fig.x, r.y),
        (After, Middle) => (fig.right(), r.y),
        (Before, EndCorner) => (cl - along_y(by), r.y),
        (After, EndCorner) => (cr + along_y(by), r.y),
        (Before, After) => (cl - c45x, cb + c45y),
        (StartCorner, After) => (r.x, cb + along_x(lx)),
        (Middle, After) => (r.x, fig.bottom()),
        (EndCorner, After) => (r.x, cb + along_x(rx)),
        (After, After) => (cr + c45x, cb + c45y),
        // Inside the figure: the edge (or corner) on the side of the reference point.
        _ => {
            let c = fig.center();
            let x = if r.x < c.x {
                fig.x
            } else if r.x > c.x {
                fig.right()
            } else {
                c.x
            };
            let y = if r.y < c.y {
                fig.y
            } else if r.y > c.y {
                fig.bottom()
            } else {
                c.y
            };
            (x, y)
        }
    };
    // Rounded corners can produce NaN for references far outside the corner band; fall back to
    // the reference coordinate on the edge, which is where the corner meets the side.
    Point::new(
        if x.is_nan() { r.x } else { x },
        if y.is_nan() { r.y } else { y },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn obj(x: f64, y: f64, w: f64, h: f64) -> End {
        End::Object {
            bounds: Rect::new(x, y, w, h),
            corner: Corner::SQUARE,
        }
    }

    #[test]
    fn side_by_side_boxes_get_a_horizontal_line_in_their_overlap() {
        // Two 120 × 55 boxes, the second lower by 20: they overlap vertically from 20 to 55.
        let p = route(
            &obj(0.0, 0.0, 120.0, 55.0),
            &obj(300.0, 20.0, 120.0, 55.0),
            &[],
        );
        assert_eq!(p, [Point::new(120.0, 37.0), Point::new(300.0, 37.0)]);
    }

    #[test]
    fn stacked_boxes_get_a_vertical_line() {
        let p = route(
            &obj(0.0, 0.0, 120.0, 55.0),
            &obj(60.0, 200.0, 120.0, 55.0),
            &[],
        );
        assert_eq!(p, [Point::new(90.0, 55.0), Point::new(90.0, 200.0)]);
    }

    #[test]
    fn diagonal_boxes_meet_at_facing_corners() {
        let p = route(
            &obj(0.0, 0.0, 100.0, 50.0),
            &obj(300.0, 200.0, 100.0, 50.0),
            &[],
        );
        assert_eq!(p, [Point::new(100.0, 50.0), Point::new(300.0, 200.0)]);
    }

    #[test]
    fn bendpoints_interpolate_between_the_two_centres() {
        // Archisurance line 467: one bendpoint, weight 1/2.
        let s = Point::new(100.0, 100.0);
        let t = Point::new(400.0, 300.0);
        let b = bendpoint(0, 1, s, t, (-107, 13), (109, 23));
        assert_eq!(b, Point::new(251.0, 218.0));
        // Two bendpoints: weights 1/3 and 2/3.
        assert_eq!(
            bendpoint(0, 2, s, t, (0, 0), (0, 0)),
            Point::new(200.0, 166.0)
        );
        assert_eq!(
            bendpoint(1, 2, s, t, (0, 0), (0, 0)),
            Point::new(300.0, 233.0)
        );
        // An unmoved bendpoint saved by Archi has offsets that agree: start = end + (t - s).
        assert_eq!(
            bendpoint(0, 1, s, t, (50, 0), (-250, -200)),
            Point::new(150.0, 100.0)
        );
    }

    #[test]
    fn ends_aim_at_their_nearest_bendpoint() {
        let s = obj(0.0, 0.0, 120.0, 55.0);
        let t = obj(300.0, 200.0, 120.0, 55.0);
        // Bendpoint straight above the target and level with the source: an L shape.
        let s_ref = Point::new(60.0, 27.0);
        let t_ref = Point::new(360.0, 227.0);
        let (sx, sy) = (360 - s_ref.x as i32, 27 - s_ref.y as i32);
        let (ex, ey) = (360 - t_ref.x as i32, 27 - t_ref.y as i32);
        let p = route(&s, &t, &[(sx, sy, ex, ey)]);
        assert_eq!(
            p,
            [
                Point::new(120.0, 27.0),
                Point::new(360.0, 27.0),
                Point::new(360.0, 200.0)
            ]
        );
    }

    #[test]
    fn rounded_corners_are_followed() {
        let fig = Rect::new(0.0, 0.0, 120.0, 55.0);
        // Aiming from far top-left: the 45° point of the 20 × 20 corner arc.
        let p = orthogonal(
            fig,
            Corner::new(20.0, 20.0),
            Point::new(-100.0, -100.0),
            Rect::new(-200.0, -200.0, 10.0, 10.0),
        );
        assert_eq!(p, Point::new(3.0, 3.0));
        // Square corner: the corner itself.
        let p = orthogonal(
            fig,
            Corner::SQUARE,
            Point::new(-100.0, -100.0),
            Rect::new(-200.0, -200.0, 10.0, 10.0),
        );
        assert_eq!(p, Point::new(0.0, 0.0));
    }

    #[test]
    fn elliptic_and_pill_corners_are_followed() {
        let fig = Rect::new(0.0, 0.0, 100.0, 50.0);
        let far = (
            Point::new(-100.0, -100.0),
            Rect::new(-200.0, -200.0, 10.0, 10.0),
        );
        // A Value's ellipse: the 45° point, (50 - trunc(cos 45° * 50), 25 - trunc(cos 45° * 25)).
        let p = orthogonal(fig, Corner::new(100.0, 50.0), far.0, far.1);
        assert_eq!(p, Point::new(15.0, 8.0));
        // A Service's pill (50 × 50 ends): level with the top half, on the rounded end.
        let p = orthogonal(
            fig,
            Corner::new(50.0, 50.0),
            Point::new(-100.0, 10.0),
            Rect::new(-200.0, 0.0, 10.0, 10.0),
        );
        // 25 - trunc(cos(asin(15 / 25)) * 25) = 25 - 20.
        assert_eq!(p, Point::new(5.0, 10.0));
    }

    #[test]
    fn a_line_end_attaches_at_the_midpoint() {
        let line = End::Line(vec![Point::new(0.0, 0.0), Point::new(100.0, 0.0)]);
        let p = route(&obj(30.0, 100.0, 40.0, 20.0), &line, &[]);
        assert_eq!(p[1], Point::new(50.0, 0.0));
        assert_eq!(p[0], Point::new(50.0, 100.0));
        assert_eq!(
            midpoint(&[
                Point::new(0.0, 0.0),
                Point::new(10.0, 10.0),
                Point::new(20.0, 0.0)
            ]),
            Point::new(10.0, 10.0)
        );
    }
}
