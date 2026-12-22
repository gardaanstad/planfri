# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy>=2", "pillow>=11", "scikit-image>=0.24", "shapely>=2"]
# ///
"""
Makes what the base map knows of Norway that its tiles don't say
(assets/norway.json): the names its land goes by, each with the line it's
written along, and where the country ends.

    uv run scripts/names.py             (or a virtualenv with the above)

OpenStreetMap's tiles name towns, lakes and peaks, but no fjord, plateau,
valley, glacier or county: what a Norwegian finds their way by. Each name
here has the ends of its line, and the script finds the way between them:
down the middle of a fjord (`fjord`), along a valley's floor (`valley`), or
straight on in a soft bend through the points given (the rest). The map
smooths it for each zoom (app/components/gl-map/vector/norway.ts).

It only needs running again if the list changes. It reads the counties'
outlines (app/lib/place-shapes.ts, Kartverket's), and where the water and the
low ground is off Terrain Tiles' elevation, kept in .dev/names/.
"""
import io
import json
import math
import re
import urllib.request
from functools import cache
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt
from skimage.graph import route_through_array

root = Path(__file__).resolve().parent.parent
kept = root / ".dev" / "names" / "terrarium"
# The elevation's zoom, of 256-pixel tiles: some 300 m a pixel in Norway.
zoom = 8

# Each name: from which of the app's whole zooms it shows, and the points its line goes through.
names = {
    "sea": {
        "Norskehavet": (4, (64.6, 3.5), (66.6, 6.5), (69.2, 10.8)),
        "Barentshavet": (5, (71.55, 24.0), (71.75, 27.5), (71.6, 31.0)),
        "Skagerrak": (6, (57.75, 8.0), (58.15, 9.0), (58.6, 10.0)),
        "Vestfjorden": (7, (67.62, 13.5), (67.95, 14.35), (68.12, 15.0)),
        "Varangerfjorden": (7, (70.03, 29.1), (69.98, 29.9), (70.03, 30.7)),
        "Frohavet": (8, (63.95, 9.05), (64.12, 9.45), (64.25, 9.95)),
        "Andfjorden": (8, (68.95, 16.45), (69.15, 16.55), (69.4, 16.7)),
        "Boknafjorden": (8, (59.13, 5.45), (59.18, 5.7), (59.23, 5.95)),
        "Oslofjorden": (8, (58.98, 10.62), (59.2, 10.6), (59.42, 10.56)),
    },
    "fjord": {
        "Sognefjorden": (7, (61.1, 5.2), (61.15, 6.55), (61.2, 7.1)),
        "Hardangerfjorden": (7, (59.73, 5.55), (60.12, 6.0), (60.4, 6.6)),
        "Trondheimsfjorden": (7, (63.48, 9.95), (63.6, 10.65), (63.85, 11.1)),
        "Porsangerfjorden": (7, (70.95, 26.3), (70.25, 25.25)),
        "Laksefjorden": (8, (70.9, 27.0), (70.5, 26.75)),
        "Tanafjorden": (8, (71.0, 28.45), (70.6, 28.35)),
        "Altafjorden": (8, (70.25, 22.95), (70.02, 23.2)),
        "Lyngenfjorden": (8, (69.92, 20.35), (69.5, 20.35)),
        "Nordfjord": (8, (61.9, 5.25), (61.87, 6.2)),
        "Storfjorden": (8, (62.42, 6.4), (62.36, 6.95)),
        "Romsdalsfjorden": (9, (62.65, 7.05), (62.56, 7.6)),
        "Ofotfjorden": (8, (68.42, 16.45), (68.44, 17.3)),
        "Tysfjorden": (9, (68.2, 16.1), (68.02, 16.2)),
        "Saltfjorden": (9, (67.23, 14.05), (67.23, 14.75)),
        "Ranfjorden": (8, (66.2, 12.95), (66.27, 13.8)),
        "Vefsnfjorden": (9, (66.0, 12.85), (65.88, 13.12)),
        "Malangen": (9, (69.52, 18.0), (69.35, 18.4)),
        "Balsfjorden": (9, (69.52, 18.85), (69.3, 19.15)),
        "Ullsfjorden": (9, (69.92, 19.9), (69.6, 19.75)),
        "Kvænangen": (9, (70.1, 21.2), (69.95, 21.6)),
        "Namsenfjorden": (9, (64.45, 11.1), (64.48, 11.42)),
        "Trondheimsleia": (8, (63.25, 8.05), (63.5, 9.1)),
        "Halsafjorden": (9, (63.08, 8.1), (62.97, 8.25)),
        "Sunndalsfjorden": (9, (62.83, 8.12), (62.7, 8.5)),
        "Bjørnafjorden": (9, (60.08, 5.4), (60.1, 5.72)),
        "Bømlafjorden": (9, (59.6, 5.2), (59.7, 5.45)),
        "Selbjørnsfjorden": (10, (59.98, 5.1), (60.0, 5.35)),
        "Korsfjorden": (10, (60.15, 5.0), (60.2, 5.2)),
        "Hjeltefjorden": (10, (60.6, 4.88), (60.42, 5.05)),
        "Fensfjorden": (9, (60.85, 4.85), (60.78, 5.3)),
        "Osterfjorden": (10, (60.53, 5.35), (60.58, 5.62)),
        "Sørfjorden": (9, (60.4, 6.6), (60.1, 6.55)),
        "Førdefjorden": (9, (61.48, 5.25), (61.47, 5.75)),
        "Dalsfjorden": (9, (61.36, 5.2), (61.37, 5.65)),
        "Aurlandsfjorden": (9, (61.08, 7.0), (60.92, 7.17)),
        "Lustrafjorden": (9, (61.27, 7.37), (61.45, 7.55)),
        "Geirangerfjorden": (10, (62.14, 7.0), (62.11, 7.18)),
        "Sulafjorden": (10, (62.44, 6.08), (62.33, 6.13)),
        "Lysefjorden": (9, (58.93, 6.12), (59.05, 6.6)),
        "Drammensfjorden": (9, (59.6, 10.42), (59.72, 10.27)),
        "Indre Oslofjord": (10, (59.72, 10.58), (59.86, 10.62)),
    },
    "mountain": {
        "Hardangervidda": (7, (60.02, 7.0), (60.17, 7.6), (60.15, 8.2)),
        "Jotunheimen": (7, (61.42, 7.95), (61.55, 8.45), (61.58, 9.0)),
        "Dovrefjell": (8, (62.22, 9.05), (62.33, 9.45), (62.33, 9.9)),
        "Rondane": (8, (61.9, 9.6), (61.97, 9.9), (61.95, 10.2)),
        "Trollheimen": (8, (62.8, 8.85), (62.86, 9.2), (62.83, 9.6)),
        "Reinheimen": (8, (62.1, 7.95), (62.17, 8.35), (62.13, 8.75)),
        "Breheimen": (9, (61.7, 7.45), (61.78, 7.7), (61.8, 8.0)),
        "Filefjell": (9, (61.17, 7.95), (61.22, 8.15), (61.21, 8.4)),
        "Setesdalsheiene": (8, (58.95, 6.95), (59.2, 7.05), (59.45, 7.05)),
        "Stølsheimen": (9, (60.9, 5.95), (60.96, 6.2), (60.95, 6.5)),
        "Hallingskarvet": (9, (60.59, 7.65), (60.64, 7.9), (60.65, 8.2)),
        "Norefjell": (9, (60.22, 9.2), (60.32, 9.15), (60.42, 9.05)),
        "Blefjell": (9, (59.75, 9.1), (59.85, 9.17), (59.95, 9.2)),
        "Gaustatoppen": (10, (59.85, 8.62), (59.86, 8.67), (59.86, 8.72)),
        "Femundsmarka": (9, (62.25, 11.95), (62.33, 12.05), (62.42, 12.1)),
        "Sylan": (9, (62.95, 12.0), (63.02, 12.1), (63.07, 12.22)),
        "Børgefjell": (8, (65.15, 13.5), (65.23, 13.9), (65.23, 14.3)),
        "Saltfjellet": (7, (66.5, 14.7), (66.67, 15.3), (66.7, 15.95)),
        "Lyngsalpene": (8, (69.4, 19.85), (69.6, 20.05), (69.8, 20.1)),
        "Finnmarksvidda": (6, (69.2, 22.8), (69.42, 24.0), (69.45, 25.3)),
        "Varangerhalvøya": (7, (70.33, 28.9), (70.42, 29.6), (70.35, 30.3)),
    },
    "ice": {
        "Jostedalsbreen": (8, (61.6, 6.7), (61.7, 6.97), (61.78, 7.3)),
        "Folgefonna": (9, (59.98, 6.33), (60.05, 6.34), (60.13, 6.4)),
        "Svartisen": (8, (66.55, 13.75), (66.64, 13.92), (66.72, 14.15)),
        "Hardangerjøkulen": (9, (60.52, 7.3), (60.55, 7.43), (60.55, 7.57)),
        "Blåmannsisen": (9, (67.24, 15.95), (67.28, 16.08), (67.3, 16.25)),
        "Øksfjordjøkelen": (9, (70.13, 21.85), (70.17, 22.05), (70.16, 22.25)),
    },
    "valley": {
        "Gudbrandsdalen": (7, (61.25, 10.3), (61.53, 9.95), (61.78, 9.53)),
        "Østerdalen": (7, (61.15, 11.35), (61.6, 11.05), (62.1, 10.65)),
        "Hallingdal": (8, (60.3, 9.25), (60.55, 9.05), (60.69, 8.85)),
        "Valdres": (8, (60.88, 9.55), (61.05, 9.1), (61.13, 8.75)),
        "Numedal": (8, (59.8, 9.6), (60.05, 9.2), (60.3, 9.05)),
        "Setesdal": (8, (58.75, 7.8), (59.05, 7.65), (59.35, 7.4)),
        "Namdalen": (8, (64.47, 11.95), (64.55, 12.5), (64.8, 13.1)),
        "Saltdalen": (9, (67.05, 15.4), (66.9, 15.32), (66.75, 15.5)),
        "Romsdalen": (9, (62.5, 7.75), (62.4, 7.85), (62.25, 8.2)),
        "Sunndalen": (9, (62.65, 8.65), (62.55, 9.0), (62.52, 9.1)),
        "Gauldalen": (9, (63.15, 10.3), (62.95, 10.45), (62.85, 11.0)),
        "Målselv": (9, (69.2, 18.55), (69.0, 18.75), (68.85, 19.1)),
    },
    "isle": {
        "Lofoten": (6, (67.93, 12.85), (68.16, 13.7), (68.33, 14.65)),
        "Vesterålen": (7, (68.62, 14.55), (68.82, 15.05), (69.05, 15.75)),
        "Senja": (7, (69.17, 17.1), (69.3, 17.45), (69.37, 17.85)),
        "Hinnøya": (8, (68.45, 15.3), (68.58, 15.75), (68.65, 16.25)),
        "Ringvassøya": (9, (69.87, 18.85), (69.93, 19.15), (69.97, 19.45)),
        "Sørøya": (8, (70.5, 22.1), (70.6, 22.6), (70.68, 23.2)),
        "Magerøya": (8, (71.0, 25.4), (71.05, 25.65), (71.05, 25.95)),
        "Hitra": (8, (63.48, 8.55), (63.55, 8.8), (63.57, 9.1)),
        "Frøya": (8, (63.68, 8.45), (63.71, 8.65), (63.72, 8.9)),
        "Smøla": (8, (63.37, 7.85), (63.4, 8.0), (63.41, 8.17)),
        "Karmøy": (9, (59.2, 5.23), (59.3, 5.24), (59.39, 5.25)),
        "Sotra": (9, (60.23, 5.07), (60.32, 5.06), (60.42, 5.0)),
        "Jæren": (8, (58.55, 5.75), (58.67, 5.68), (58.79, 5.68)),
    },
    # The counties at their middles, in capitals.
    "county": {
        "Finnmark": (6, (69.95, 24.6), (69.95, 25.6), (69.93, 26.6)),
        "Troms": (6, (69.0, 18.5), (69.08, 19.2), (69.1, 19.9)),
        "Nordland": (6, (65.7, 13.0), (66.1, 13.5), (66.5, 14.1)),
        "Trøndelag": (6, (64.12, 11.2), (64.2, 11.8), (64.22, 12.45)),
        "Møre og Romsdal": (7, (62.63, 7.3), (62.72, 7.9), (62.78, 8.5)),
        "Vestland": (6, (60.72, 5.4), (60.78, 6.1), (60.8, 6.8)),
        "Rogaland": (6, (58.85, 5.95), (58.9, 6.4), (58.9, 6.85)),
        "Agder": (6, (58.4, 7.1), (58.5, 7.6), (58.55, 8.1)),
        "Telemark": (6, (59.42, 8.2), (59.47, 8.6), (59.47, 9.05)),
        "Buskerud": (6, (60.35, 8.8), (60.42, 9.2), (60.45, 9.65)),
        "Innlandet": (6, (61.33, 10.2), (61.38, 10.9), (61.38, 11.6)),
        "Vestfold": (7, (59.27, 10.0), (59.3, 10.15), (59.31, 10.32)),
        "Akershus": (7, (59.98, 11.05), (60.02, 11.3), (60.03, 11.55)),
        "Østfold": (7, (59.4, 11.05), (59.42, 11.3), (59.42, 11.55)),
    },
}


def on_world(lat, lon):
    """A place's row and column among the zoom's pixels."""
    s = math.sin(math.radians(lat))
    return (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * 2**zoom * 256, (lon + 180) / 360 * 2**zoom * 256


def off_world(row, column):
    return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * row / 256 / 2**zoom)))), column / 256 / 2**zoom * 360 - 180


@cache
def tile(x, y):
    """A tile's elevation in metres."""
    file = kept / f"{x}-{y}.png"
    if not file.exists():
        file.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{zoom}/{x}/{y}.png", timeout=60) as answer:
            file.write_bytes(answer.read())
    rgb = np.asarray(Image.open(io.BytesIO(file.read_bytes())).convert("RGB"), np.float32)
    return rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768


def elevation(top, left, bottom, right):
    """The elevation over a window of the zoom's pixels."""
    (y0, x0), (y1, x1) = (top // 256, left // 256), ((bottom - 1) // 256, (right - 1) // 256)
    sheet = np.block([[tile(x, y) for x in range(x0, x1 + 1)] for y in range(y0, y1 + 1)])
    return sheet[top - y0 * 256 : bottom - y0 * 256, left - x0 * 256 : right - x0 * 256]


def way(points, kind):
    """The way through points by water, keeping off the shores, or by low ground."""
    at = np.array([on_world(*point) for point in points])
    margin = 60
    (top, left), (bottom, right) = np.floor(at.min(0)).astype(int) - margin, np.ceil(at.max(0)).astype(int) + margin
    window = elevation(top, left, bottom, right)
    if kind == "fjord":
        water = window <= 0.5
        cost = np.where(water, 1 + 24 / (1 + distance_transform_edt(water)), 4000)
    else:
        cost = 1 + np.maximum(window, 0) / 60 + (window <= 0.5) * 20
    steps = []
    for one, next_ in zip(at[:-1], at[1:]):
        route, _ = route_through_array(cost, tuple((one - (top, left)).round().astype(int)), tuple((next_ - (top, left)).round().astype(int)), fully_connected=True, geometric=True)
        steps += route[1:] if steps else route
    # A point every couple of kilometres, less the stair's steps.
    line = np.array(steps, float)
    smooth = np.array([line[max(0, i - 4) : i + 5].mean(0) for i in range(len(line))])
    chosen = smooth[np.unique(np.linspace(0, len(smooth) - 1, max(3, len(smooth) // 6)).round().astype(int))]
    return [off_world(row + top, column + left) for row, column in chosen]


def bend(points):
    """A soft bend through three points."""
    a, b, c = (np.array(point) for point in points)
    return [tuple(a * (1 - t) * (1 - 2 * t) + b * 4 * t * (1 - t) + c * t * (2 * t - 1)) for t in np.linspace(0, 1, 9)]


def border():
    """Norway and the sea off it, as one ring: its land border, then round by the Barents Sea, the Atlantic and Skagerrak."""
    from shapely.geometry import Polygon
    from shapely.ops import unary_union

    text = (root / "app/lib/place-shapes.ts").read_text()
    counties = json.loads(re.sub(r",\s*\}", "}", re.search(r"countyShapes[^{]*(\{.*?\});", text, re.S).group(1)))
    rings = []
    for shape in counties.values():
        steps = [int(n) for n in shape.split()]
        lat, lon, ring = 0, 0, []
        for dlat, dlon in zip(steps[::2], steps[1::2]):
            lat, lon = lat + dlat, lon + dlon
            ring.append((lon / 100, lat / 100))
        rings.append(Polygon(ring).buffer(0.012))
    land = unary_union(rings)
    whole = max(getattr(land, "geoms", [land]), key=lambda one: one.area).buffer(-0.012)
    ring = list(max(getattr(whole, "geoms", [whole]), key=lambda one: one.area).simplify(0.012).exterior.coords)[:-1]
    near = lambda lon, lat: min(range(len(ring)), key=lambda i: (ring[i][0] - lon) ** 2 + (2 * (ring[i][1] - lat)) ** 2)
    # From Svinesund to Grense Jakobselv, by land: the way round with fewer points west of 10 degrees.
    a, b = near(11.2, 59.08), near(30.85, 69.8)
    ways = [ring[a : b + 1] if a < b else ring[a:] + ring[: b + 1], (ring[b : a + 1] if b < a else ring[b:] + ring[: a + 1])[::-1]]
    inland = min(ways, key=lambda one: sum(lon < 10 for lon, _ in one))
    return [*inland, (31.5, 70.5), (36, 73), (36, 82), (-15, 82), (-15, 62), (-1, 61), (3, 56), (7.5, 57.4), (10.2, 58.55), (11.0, 58.95)]


if __name__ == "__main__":
    out = []
    for kind, listed in names.items():
        for name, (from_, *points) in listed.items():
            line = way(points, kind) if kind in ("fjord", "valley") else bend(points)
            out.append({"name": name, "kind": kind, "from": from_, "line": [round(value, 3) for lat, lon in line for value in (lon, lat)]})
    norway = {"border": [round(value, 3) for point in border() for value in point], "names": out}
    file = root / "assets" / "norway.json"
    file.write_text(json.dumps(norway, ensure_ascii=False, separators=(",", ":")).replace('{"name"', '\n{"name"') + "\n")
    print(f"{len(out)} names, {len(norway['border']) // 2} points of border, {file.stat().st_size / 1000:.0f} kB")
