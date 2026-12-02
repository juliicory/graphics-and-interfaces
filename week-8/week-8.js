const gameCanvas = document.querySelector("#game-canvas");
const ctx = gameCanvas.getContext("2d");
const bar = document.querySelector(".game-bar");
const toolBtns = document.querySelectorAll("[data-tool]");
const palette = document.querySelector("#palette");
const clearBtn = document.querySelector("#clear-btn");

// Random background color, chosen each time the page loads.
// Hue is anywhere from 329° (pink) through red and orange to 55° (yellow),
// wrapping past 0°. Saturation 26-100% and lightness 42-85% are the HSL
// bounds of the original HSV range (S 30-80%, V 70-100%).
const HUE_START = 350;
const HUE_SPAN = 360 - 329 + 55;

const hue = (HUE_START + Math.random() * HUE_SPAN) % 360;
const sat = 26 + Math.random() * 50;
const light = 60 + Math.random() * 50;
const bgColor = `hsl(${hue}, ${sat}%, ${light}%)`;

// ------------------------------------------------------------
// World: a coarse grid for terrain, free-moving agents on top
// ------------------------------------------------------------

const CELL = 10;
const MAX_SPRITES = 1000;

// Boid parameters: speeds are px/s, weights scale each steering rule.
const BOID = {
    minSpeed: 18,
    maxSpeed: 40,
    maxForce: 160,
    perception: 50, // px: how far a boid sees flockmates
    separation: 8, // px: personal space (also the hard minimum distance)
    sepWeight: 0.5,
    aliWeight: 0.3,
    cohWeight: 0.3,
    foodWeight: 2.5,
    wallWeight: 3,
    wander: 50, // random jitter acceleration
    attract: 1, // rad/s: original pull toward own group, turns heading toward its center
    jitterRange: 16, // px: sprites this close bias each other's jitter apart
    wobble: 3, // rad/s: random heading drift, like the original wandering movement
};
const BUCKET = BOID.perception; // spatial-grid cell size for neighbour lookups
// One color per group, in rainbow order (ROYGBIV).
const SPECIES = [
    { name: "Red", color: "#d62828" },
    { name: "Orange", color: "#f77f00" },
    { name: "Yellow", color: "#f4c20d" },
    { name: "Green", color: "#2d9a4a" },
    { name: "Blue", color: "#1d4ed8" },
    { name: "Indigo", color: "#4b0082" },
    { name: "Violet", color: "#a855f7" },
];

let cols = 0;
let rows = 0;
let wall;   // 1 where an obstacle is
let wallHp; // obstacles wear down as sprites push against them
let food;   // 0..1 amount per cell

// Paths sprites leave behind are drawn as lines onto their own layer, which
// slowly fades out, so busy routes stay visible longer.
let trailCanvas = document.createElement("canvas");
let trailCtx = trailCanvas.getContext("2d");
let trailFadeTimer = 0;
let sprites = [];
// Obstacles are collision cells underneath, but drawn as short line segments
// whose thickness jitters every frame. A segment disappears once the cell at
// its midpoint is carved away or erased.
let obstacleLines = [];

// Food and obstacles are drawn onto cached layers instead of being redrawn
// cell by cell every frame. Obstacles redraw at JITTER_FPS (or right away when
// edited); food redraws at FOOD_FPS (or right away when edited).
const obstacleCanvas = document.createElement("canvas");
const obstacleCtx = obstacleCanvas.getContext("2d");
const foodCanvas = document.createElement("canvas");
const foodCtx = foodCanvas.getContext("2d");
const FOOD_FPS = 10;
let obstacleDirty = true;
let foodDirty = true;
let foodTimer = 0;
let frameCount = 0;
let bucketGrid = []; // neighbour-lookup grid, reused between frames
const OBSTACLE_WIDTH = 32; // px at full health
const OUTLINE_WIDTH = 3; // px outline on each obstacle line at full health
const OBSTACLE_JITTER = 0.5; // thickness varies by +/- this fraction
const JITTER_FPS = 10; // obstacle thickness re-rolls this many times a second
let jitterTimer = 0;
let jitterNow = false; // true on the frame the thickness should change
let popups = []; // short-lived text labels ("conflict", "eat", "block") at event sites
const MAX_POPUPS = 150;
const POPUP_LIFE = 4; // seconds a label stays on screen

function say(text, x, y) {
    if (popups.length < MAX_POPUPS) popups.push({ text, x, y, life: POPUP_LIFE });
}

const stats = { fights: 0, joins: 0, births: 0, deaths: 0, carved: 0 };
let history = [];
let sampleTimer = 0;

function resize() {
    const old = { cols, rows, wall, wallHp, food };

    gameCanvas.width = window.innerWidth;
    gameCanvas.height = window.innerHeight;
    obstacleCanvas.width = foodCanvas.width = gameCanvas.width;
    obstacleCanvas.height = foodCanvas.height = gameCanvas.height;
    obstacleDirty = foodDirty = true;
    // keep existing paths when the window is resized
    const prevTrail = trailCanvas;
    trailCanvas = document.createElement("canvas");
    trailCanvas.width = gameCanvas.width;
    trailCanvas.height = gameCanvas.height;
    trailCtx = trailCanvas.getContext("2d");
    trailCtx.drawImage(prevTrail, 0, 0);
    trailCtx.lineWidth = 2;
    trailCtx.lineCap = "round";
    trailCtx.globalAlpha = 0.3; // paths are a see-through version of the group color
    // the bottom bar covers part of the canvas, so the world stops above it
    cols = Math.floor(window.innerWidth / CELL);
    rows = Math.floor((window.innerHeight - bar.offsetHeight) / CELL);

    wall = new Uint8Array(cols * rows);
    wallHp = new Float32Array(cols * rows);
    food = new Float32Array(cols * rows);

    if (old.wall) {
        for (let y = 0; y < Math.min(rows, old.rows); y++) {
            for (let x = 0; x < Math.min(cols, old.cols); x++) {
                const i = y * cols + x;
                const j = y * old.cols + x;
                wall[i] = old.wall[j];
                wallHp[i] = old.wallHp[j];
                food[i] = old.food[j];
            }
        }
    }
    sprites.forEach((s) => {
        s.x = Math.min(s.x, cols * CELL - 1);
        s.y = Math.min(s.y, rows * CELL - 1);
    });
}
resize();
window.addEventListener("resize", resize);

const cellAt = (x, y) => Math.floor(y / CELL) * cols + Math.floor(x / CELL);
const inGrid = (x, y) => x >= 0 && y >= 0 && x < cols && y < rows;

// ------------------------------------------------------------
// Brush menu
// ------------------------------------------------------------

let tool = null;
let species = 0;
let painting = false;
let last = null;
let travelled = 0;
const SPAWN_SPACING = 56; // px of drag between spawned groups

toolBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
        tool = tool === btn.dataset.tool ? null : btn.dataset.tool;
        toolBtns.forEach((b) => {
            const on = b.dataset.tool === tool;
            b.classList.toggle("active", on);
            b.setAttribute("aria-pressed", String(on));
        });
        gameCanvas.style.cursor = tool ? "crosshair" : "default";
    });
});

// Palette: one swatch per group color; the selected one is used by the Group brush.
const swatches = SPECIES.map((sp, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "swatch";
    btn.title = sp.name;
    btn.setAttribute("aria-label", `${sp.name} group`);
    btn.style.background = sp.color;
    btn.addEventListener("click", () => {
        species = i;
        showSpecies();
    });
    palette.appendChild(btn);
    return btn;
});

function showSpecies() {
    swatches.forEach((b, i) => b.classList.toggle("active", i === species));
}
showSpecies();

clearBtn.addEventListener("click", () => {
    wall.fill(0);
    wallHp.fill(0);
    food.fill(0);
    trailCtx.clearRect(0, 0, trailCanvas.width, trailCanvas.height);
    sprites = [];
    popups = [];
    arrows = [];
    deathMarks = [];
    obstacleLines = [];
    obstacleDirty = foodDirty = true;
    history = [];
    Object.keys(stats).forEach((k) => (stats[k] = 0));
});

// Every ARROW_EVERYth sprite ever created leaves a trail: every ARROW_INTERVAL
// seconds it drops an arrow at its current position pointing along its heading.
// Counting by creation order (not list position) keeps the same sprites marked
// as others die and are born.
const ARROW_EVERY = 50;
const ARROW_INTERVAL = 3; // seconds between dropped arrows
const ARROW_LIFE = 10;    // seconds an arrow stays (fading over its last second, like the text)
const MAX_ARROWS = 400;
let arrows = [];

// A large transparent circle marks where a sprite died, in its group color.
const DEATH_LIFE = 7;      // seconds a death circle stays (fading over its last second)
const DEATH_RADIUS = 8;   // px
const MAX_DEATH_MARKS = 300;
let deathMarks = [];
let spriteCounter = 0;

function newSprite(x, y, sp, energy = 0.8) {
    const a = Math.random() * Math.PI * 2;
    const v = BOID.minSpeed + Math.random() * (BOID.maxSpeed - BOID.minSpeed);
    return {
        x: Math.max(0, Math.min(cols * CELL - 1, x)),
        y: Math.max(0, Math.min(rows * CELL - 1, y)),
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        id: ++spriteCounter,
        species: sp,
        energy,
        cool: 0,
        stuck: 0,
        // bold sprites don't dodge obstacles, so they are the ones that carve paths
        bold: Math.random() < 0.3,
        side: Math.random() < 0.5 ? 1 : -1,
    };
}

function spawn(x, y, sp) {
    if (sprites.length >= MAX_SPRITES) return null;
    const s = newSprite(x, y, sp);
    sprites.push(s);
    return s;
}

// Paint terrain / erase in a small round brush around a pixel position.
function paint(px, py) {
    obstacleDirty = foodDirty = true;
    const cx = Math.floor(px / CELL);
    const cy = Math.floor(py / CELL);
    const r = tool === "obstacle" ? 1 : 2;
    for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
            if (dx * dx + dy * dy > r * r + 1) continue;
            const x = cx + dx;
            const y = cy + dy;
            if (!inGrid(x, y)) continue;
            const i = y * cols + x;
            if (tool === "obstacle") {
                wall[i] = 1;
                wallHp[i] = 1;
                food[i] = 0;
            } else if (tool === "food") {
                if (!wall[i]) food[i] = 1;
            } else if (tool === "erase") {
                wall[i] = 0;
                food[i] = 0;
            }
        }
    }
    if (tool === "erase") {
        sprites = sprites.filter((s) => Math.hypot(s.x - px, s.y - py) > r * CELL);
        trailCtx.save();
        trailCtx.globalCompositeOperation = "destination-out";
        trailCtx.globalAlpha = 1;
        trailCtx.beginPath();
        trailCtx.arc(px, py, r * CELL, 0, Math.PI * 2);
        trailCtx.fill();
        trailCtx.restore();
    }
}

// One brush application at a point: terrain tools paint, the group tool spawns.
function apply(x, y) {
    if (tool === "group") {
        for (let k = 0; k < 8; k++) {
            const a = Math.random() * Math.PI * 2;
            const d = Math.random() * 25;
            spawn(x + Math.cos(a) * d, y + Math.sin(a) * d, species);
        }
    } else {
        if (tool === "obstacle") obstacleLines.push({ x0: x, y0: y, x1: x, y1: y });
        paint(x, y);
    }
}

function paintLine(x0, y0, x1, y1) {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(dist / (CELL / 2)));
    for (let k = 1; k <= steps; k++) {
        if (tool === "obstacle") {
            // short pieces so carving one spot only removes the nearby piece
            obstacleLines.push({
                x0: x0 + ((x1 - x0) * (k - 1)) / steps,
                y0: y0 + ((y1 - y0) * (k - 1)) / steps,
                x1: x0 + ((x1 - x0) * k) / steps,
                y1: y0 + ((y1 - y0) * k) / steps,
            });
        }
        paint(x0 + ((x1 - x0) * k) / steps, y0 + ((y1 - y0) * k) / steps);
    }
}

gameCanvas.addEventListener("pointerdown", (e) => {
    if (!tool) return;
    gameCanvas.setPointerCapture(e.pointerId);
    painting = true;
    travelled = 0;
    last = { x: e.clientX, y: e.clientY };
    apply(last.x, last.y);
});

gameCanvas.addEventListener("pointermove", (e) => {
    if (!painting) return;
    if (tool === "group") {
        // spawn a group every SPAWN_SPACING pixels of drag
        travelled += Math.hypot(e.clientX - last.x, e.clientY - last.y);
        if (travelled >= SPAWN_SPACING) {
            travelled = 0;
            apply(e.clientX, e.clientY);
        }
    } else {
        paintLine(last.x, last.y, e.clientX, e.clientY);
    }
    last = { x: e.clientX, y: e.clientY };
});

function stopPainting() {
    painting = false;
    last = null;
}
gameCanvas.addEventListener("pointerup", stopPainting);
gameCanvas.addEventListener("pointercancel", stopPainting);

// ------------------------------------------------------------
// Simulation
// ------------------------------------------------------------

function stepTerrain(dt) {
    const grow = 0.05 * dt;
    const seed = 0.02 * dt;
    for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
            const i = y * cols + x;
            const f = food[i];
            if (f <= 0) continue;
            // food regrows toward full, and full patches spread to a neighbour
            if (f < 1) {
                food[i] = Math.min(1, f + grow);
            } else if (Math.random() < seed) {
                const nx = x + Math.floor(Math.random() * 3) - 1;
                const ny = y + Math.floor(Math.random() * 3) - 1;
                if (inGrid(nx, ny)) {
                    const j = ny * cols + nx;
                    if (!wall[j] && food[j] === 0) food[j] = 0.2;
                }
            }
        }
    }
}

// Heading toward the most attractive nearby food, or null.
function foodHeading(s) {
    const cx = Math.floor(s.x / CELL);
    const cy = Math.floor(s.y / CELL);
    let best = 0;
    let bx = 0;
    let by = 0;
    for (let dy = -5; dy <= 5; dy++) {
        for (let dx = -5; dx <= 5; dx++) {
            const x = cx + dx;
            const y = cy + dy;
            if (!inGrid(x, y)) continue;
            const i = y * cols + x;
            if (wall[i] || food[i] < 0.05) continue;
            const score = food[i] / (1 + (dx * dx + dy * dy) * 0.15);
            if (score > best) {
                best = score;
                bx = x;
                by = y;
            }
        }
    }
    if (!best) return null;
    return Math.atan2((by + 0.5) * CELL - s.y, (bx + 0.5) * CELL - s.x);
}

// Sprites of different species meet: they either fight or, if one is
// starving, it may defect and join the other population.
function meet(a, b) {
    const weak = a.energy < 0.3 ? a : b.energy < 0.3 ? b : null;
    if (weak && Math.random() < 0.5) {
        weak.species = weak === a ? b.species : a.species;
        weak.cool = 2;
        stats.joins++;
        return;
    }
    const powerA = a.energy * (0.7 + Math.random() * 0.6);
    const powerB = b.energy * (0.7 + Math.random() * 0.6);
    const [winner, loser] = powerA >= powerB ? [a, b] : [b, a];
    loser.energy -= 0.5;
    winner.energy -= 0.15;
    a.cool = b.cool = 1;
    stats.fights++;
    say("conflict", (a.x + b.x) / 2, (a.y + b.y) / 2);
}

// Adds a boid steering force: accelerate toward moving at maxSpeed along (dx, dy).
const accel = { x: 0, y: 0 };
function steer(s, dx, dy, weight) {
    const m = Math.hypot(dx, dy);
    if (m === 0) return;
    accel.x += ((dx / m) * BOID.maxSpeed - s.vx) * weight;
    accel.y += ((dy / m) * BOID.maxSpeed - s.vy) * weight;
}

// Turn a sprite's velocity by an angle (radians).
function rotate(s, angle) {
    const c = Math.cos(angle);
    const n = Math.sin(angle);
    const vx = s.vx * c - s.vy * n;
    s.vy = s.vx * n + s.vy * c;
    s.vx = vx;
}

function stepSprites(dt) {
    // spatial grid so each boid only looks at nearby sprites
    const bw = Math.floor((cols * CELL) / BUCKET) + 1;
    const bh = Math.floor((rows * CELL) / BUCKET) + 1;
    if (bucketGrid.length !== bw * bh) {
        bucketGrid = new Array(bw * bh);
    } else {
        for (let k = 0; k < bucketGrid.length; k++) if (bucketGrid[k]) bucketGrid[k].length = 0;
    }
    const buckets = bucketGrid;
    sprites.forEach((s, i) => {
        s.idx = i;
        s.cool = Math.max(0, s.cool - dt);
        const b = Math.floor(s.y / BUCKET) * bw + Math.floor(s.x / BUCKET);
        (buckets[b] || (buckets[b] = [])).push(s);
    });

    const percep2 = BOID.perception * BOID.perception;
    const sep2 = BOID.separation * BOID.separation;
    const jitter2 = BOID.jitterRange * BOID.jitterRange;
    const maxX = cols * CELL;
    const maxY = rows * CELL;
    const born = [];

    sprites.forEach((s) => {
        s.energy -= 0.02 * dt;
        s.sayCool = Math.max(0, (s.sayCool || 0) - dt);

        // marked sprites drop a heading arrow every few seconds; each starts its
        // cycle at a random point so they don't all drop at the same moment
        if (s.id % ARROW_EVERY === 0) {
            s.arrowTimer = (s.arrowTimer === undefined ? Math.random() * ARROW_INTERVAL : s.arrowTimer) - dt;
            if (s.arrowTimer <= 0) {
                s.arrowTimer = ARROW_INTERVAL;
                arrows.push({ x: s.x, y: s.y, angle: Math.atan2(s.vy, s.vx), color: SPECIES[s.species].color, life: ARROW_LIFE });
                if (arrows.length > MAX_ARROWS) arrows.shift();
            }
        }

        // look at nearby sprites: flockmates feed the three boid rules,
        // sprites of another species may start a fight
        let awayX = 0, awayY = 0, sepX = 0, sepY = 0, aliX = 0, aliY = 0, cohX = 0, cohY = 0, count = 0;
        const bx = Math.floor(s.x / BUCKET);
        const by = Math.floor(s.y / BUCKET);
        for (let oy = by - 1; oy <= by + 1; oy++) {
            for (let ox = bx - 1; ox <= bx + 1; ox++) {
                if (ox < 0 || oy < 0 || ox >= bw || oy >= bh) continue;
                const list = buckets[oy * bw + ox];
                if (!list) continue;
                for (const o of list) {
                    if (o === s) continue;
                    const dx = o.x - s.x;
                    const dy = o.y - s.y;
                    const d2 = dx * dx + dy * dy;
                    // nearby sprites of any color bias the jitter away from them
                    if (d2 < jitter2 && d2 > 0) {
                        awayX -= dx / d2;
                        awayY -= dy / d2;
                    }
                    // hard minimum distance: any two sprites get pushed apart
                    if (d2 < sep2 && d2 > 0) {
                        const d = Math.sqrt(d2);
                        const push = (BOID.separation - d) * 0.5;
                        const px = s.x - (dx / d) * push;
                        const py = s.y - (dy / d) * push;
                        if (inGrid(Math.floor(px / CELL), Math.floor(py / CELL)) && !wall[cellAt(px, py)]) {
                            s.x = px;
                            s.y = py;
                        }
                    }
                    if (o.species === s.species) {
                        if (d2 >= percep2) continue;
                        aliX += o.vx; aliY += o.vy;
                        cohX += o.x; cohY += o.y;
                        count++;
                        if (d2 < sep2 && d2 > 0) {
                            sepX -= dx / d2;
                            sepY -= dy / d2;
                        }
                    } else if (d2 < 144 && o.idx > s.idx && s.cool === 0 && o.cool === 0) {
                        meet(s, o);
                    }
                }
            }
        }

        accel.x = 0;
        accel.y = 0;
        if (count > 0) {
            steer(s, aliX, aliY, BOID.aliWeight);                             // alignment
            steer(s, cohX / count - s.x, cohY / count - s.y, BOID.cohWeight); // cohesion
            steer(s, sepX, sepY, BOID.sepWeight);                             // separation
        }

        // food attracts every boid, strongly when hungry and weakly when full
        if (s.fh === undefined || (frameCount + s.idx) % 4 === 0) s.fh = foodHeading(s);
        const heading = s.fh;
        const chasing = heading !== null && s.energy < 1.2;
        if (heading !== null) {
            const pull = s.energy < 1.2 ? 1 : 0.4;
            steer(s, Math.cos(heading), Math.sin(heading), BOID.foodWeight * pull);
        }

        // dodge obstacles ahead (bold sprites don't, so they dig through)
        const speed = Math.hypot(s.vx, s.vy) || 1;
        if (!s.bold) {
            const lx = s.x + (s.vx / speed) * 14;
            const ly = s.y + (s.vy / speed) * 14;
            if (inGrid(Math.floor(lx / CELL), Math.floor(ly / CELL)) && wall[cellAt(lx, ly)]) {
                steer(s, -s.vy * s.side, s.vx * s.side, BOID.wallWeight);
                steer(s, -s.vx, -s.vy, BOID.wallWeight * 0.5);
            }
        }

        // keep inside the world
        const margin = 25;
        if (s.x < margin) steer(s, 1, 0, BOID.wallWeight);
        if (s.x > maxX - margin) steer(s, -1, 0, BOID.wallWeight);
        if (s.y < margin) steer(s, 0, 1, BOID.wallWeight);
        if (s.y > maxY - margin) steer(s, 0, -1, BOID.wallWeight);

        // random jitter, pushed away from close neighbours so it spreads sprites out
        accel.x += (Math.random() - 0.5) * 2 * BOID.wander;
        accel.y += (Math.random() - 0.5) * 2 * BOID.wander;
        const awayLen = Math.hypot(awayX, awayY);
        if (awayLen > 0) {
            accel.x += (awayX / awayLen) * BOID.wander * 1.5;
            accel.y += (awayY / awayLen) * BOID.wander * 1.5;
        }
        const am = Math.hypot(accel.x, accel.y);
        if (am > BOID.maxForce) {
            accel.x *= BOID.maxForce / am;
            accel.y *= BOID.maxForce / am;
        }

        s.vx += accel.x * dt;
        s.vy += accel.y * dt;
        const v = Math.hypot(s.vx, s.vy) || 1;
        const clamped = Math.max(BOID.minSpeed, Math.min(BOID.maxSpeed, v));
        s.vx *= clamped / v;
        s.vy *= clamped / v;

        // original attraction to own type: while not chasing food, turn the
        // heading toward the group's center at a fixed rate (this is what
        // makes groups circle each other)
        if (count > 0 && !chasing) {
            const want = Math.atan2(cohY / count - s.y, cohX / count - s.x);
            const diff = Math.atan2(Math.sin(want - Math.atan2(s.vy, s.vx)), Math.cos(want - Math.atan2(s.vy, s.vx)));
            const step = Math.max(-BOID.attract * dt, Math.min(BOID.attract * dt, diff));
            rotate(s, step);
        }

        // random heading drift so sprites aren't locked to the flock
        const turn = (Math.random() - 0.5) * BOID.wobble * dt;
        rotate(s, turn);

        // eat
        const here = cellAt(s.x, s.y);
        if (food[here] > 0) {
            const eat = Math.min(food[here], 0.6 * dt);
            food[here] -= eat;
            s.energy += eat * 0.8;
            if (s.sayCool === 0) {
                say("eat", s.x, s.y);
                s.sayCool = 2;
            }
        }

        // move; pushing against an obstacle slowly wears it away
        const nx = s.x + s.vx * dt;
        const ny = s.y + s.vy * dt;
        if (nx < 0 || ny < 0 || nx >= maxX || ny >= maxY) {
            s.vx = -s.vx;
            s.vy = -s.vy;
        } else {
            const next = cellAt(nx, ny);
            if (wall[next] && !wall[here]) {
                wallHp[next] -= 0.35 * dt;
                if (s.sayCool === 0) {
                    say("block", s.x, s.y);
                    s.sayCool = 2;
                }
                if (wallHp[next] <= 0) {
                    wall[next] = 0;
                    stats.carved++;
                }
                s.stuck += dt;
                if (s.stuck > 0.6) {
                    // give up and turn away
                    rotate(s, Math.PI * (0.5 + Math.random()));
                    s.stuck = 0;
                }
            } else {
                s.x = nx;
                s.y = ny;
                s.stuck = 0;
                // leave a line behind, in a transparent version of the group color
                if (s.tx === undefined) {
                    s.tx = nx;
                    s.ty = ny;
                } else if (Math.hypot(nx - s.tx, ny - s.ty) >= 4) {
                    trailCtx.strokeStyle = SPECIES[s.species].color;
                    trailCtx.beginPath();
                    trailCtx.moveTo(s.tx, s.ty);
                    trailCtx.lineTo(nx, ny);
                    trailCtx.stroke();
                    s.tx = nx;
                    s.ty = ny;
                }
            }
        }

        // reproduce
        if (s.energy > 1.3 && sprites.length + born.length < MAX_SPRITES) {
            s.energy *= 0.5;
            born.push(newSprite(s.x, s.y, s.species, s.energy));
            stats.births++;
            say("spawn", s.x, s.y);
        }
        s.energy = Math.min(s.energy, 1.6);
    });

    const before = sprites.length;
    sprites = sprites.filter((s) => {
        if (s.energy > 0) return true;
        say("death", s.x, s.y);
        deathMarks.push({ x: s.x, y: s.y, color: SPECIES[s.species].color, life: DEATH_LIFE });
        if (deathMarks.length > MAX_DEATH_MARKS) deathMarks.shift();
        return false;
    });
    stats.deaths += before - sprites.length;
    sprites.push(...born);
}

function sample() {
    const pop = SPECIES.map(() => 0);
    sprites.forEach((s) => pop[s.species]++);
    let totalFood = 0;
    for (let i = 0; i < food.length; i++) totalFood += food[i];
    history.push({ pop, food: totalFood });
    if (history.length > 240) history.shift();
}

// ------------------------------------------------------------
// Drawing
// ------------------------------------------------------------

// Stable pseudo-random number in [0, 1) from an integer, so each food circle
// keeps its size from frame to frame.
function hash01(n) {
    let h = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Each obstacle segment is drawn as two parallel lines that together make up
// its thickness. Every line has its own outline, and all widths jitter
// independently. All outlines are drawn first, then all fills, so neighbouring
// segments don't paint outlines over each other's fills.
function renderObstacles() {
    obstacleCtx.clearRect(0, 0, obstacleCanvas.width, obstacleCanvas.height);
    const parts = [];
    const alive = [];
    obstacleLines.forEach((l) => {
        const cx = Math.floor((l.x0 + l.x1) / 2 / CELL);
        const cy = Math.floor((l.y0 + l.y1) / 2 / CELL);
        if (!inGrid(cx, cy) || !wall[cy * cols + cx]) return;
        alive.push(l);

        // thickness jitters, re-rolled at JITTER_FPS
        if (!l.j || jitterNow) {
            const roll = () => 1 + (Math.random() - 0.5) * 2 * OBSTACLE_JITTER;
            l.j = [roll(), roll()]; // line widths
            l.o = [roll(), roll()]; // outline widths
        }
        // the lines thin out as sprites eat through the cell under them
        const health = Math.max(0.1, wallHp[cy * cols + cx]);

        const dx = l.x1 - l.x0;
        const dy = l.y1 - l.y0;
        const len = Math.hypot(dx, dy);
        const nx = len > 0 ? -dy / len : 0;
        const ny = len > 0 ? dx / len : 1;

        // tile widths (outline included) sit side by side across the thickness
        const tiles = l.j.map((j) => (OBSTACLE_WIDTH * health * j) / 2);
        const total = tiles[0] + tiles[1];
        let offset = -total / 2;
        tiles.forEach((tile, k) => {
            const centre = offset + tile / 2;
            offset += tile;
            const outline = Math.min(tile / 2 - 0.5, OUTLINE_WIDTH * health * l.o[k]);
            parts.push({
                x0: l.x0 + nx * centre,
                y0: l.y0 + ny * centre,
                x1: l.x1 + nx * centre,
                y1: l.y1 + ny * centre,
                outer: tile,
                inner: Math.max(0.5, tile - 2 * Math.max(0.25, outline)),
            });
        });
    });

    obstacleLines = alive; // segments over carved or erased cells are gone for good
    obstacleCtx.lineCap = "round";
    [["#6f6f6f", "outer"], ["lightgrey", "inner"]].forEach(([color, key]) => {
        obstacleCtx.strokeStyle = color;
        parts.forEach((p) => {
            obstacleCtx.lineWidth = p[key];
            obstacleCtx.beginPath();
            obstacleCtx.moveTo(p.x0, p.y0);
            obstacleCtx.lineTo(p.x1, p.y1);
            obstacleCtx.stroke();
        });
    });
}

function renderFood() {
    foodCtx.clearRect(0, 0, foodCanvas.width, foodCanvas.height);
    for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
            const i = y * cols + x;
            if (!wall[i] && food[i] > 0) {
                // a circle centred in the cell; each cell has its own fixed size,
                // and the circle shrinks as the food is eaten
                const hash = hash01(i);
                const radius = (CELL / 2) * (0.4 + 0.8 * hash) * (0.4 + 0.6 * food[i]);
                foodCtx.fillStyle = `rgba(58, 125, 68, ${0.2 + 0.8 * food[i]})`;
                foodCtx.beginPath();
                foodCtx.arc(x * CELL + CELL / 2, y * CELL + CELL / 2, radius, 0, Math.PI * 2);
                foodCtx.fill();
            }
        }
    }
}

function drawWorld() {
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, gameCanvas.width, gameCanvas.height);
    ctx.drawImage(trailCanvas, 0, 0);

    if (foodDirty) {
        renderFood();
        foodDirty = false;
    }
    ctx.drawImage(foodCanvas, 0, 0);

    if (obstacleDirty || jitterNow) {
        renderObstacles();
        obstacleDirty = false;
    }
    ctx.drawImage(obstacleCanvas, 0, 0);

    // death circles: large and transparent, fading out like the text labels
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([]);
    deathMarks.forEach((d) => {
        // the fill is faint; the black outline is fully opaque until it fades
        const fade = Math.min(1, d.life);
        ctx.fillStyle = d.color;
        ctx.beginPath();
        ctx.arc(d.x, d.y, DEATH_RADIUS, 0, Math.PI * 2);
        ctx.globalAlpha = 0.3 * fade;
        ctx.fill();
        ctx.globalAlpha = fade;
        ctx.stroke();
    });
    ctx.globalAlpha = 1;

    // dropped arrows: chunky filled shapes with a black outline, centred on the
    // spot where they were left
    const half = 19.125;   // half the arrow length
    const shaft = 3.5;     // half the shaft thickness
    const headLen = 12;
    const headHalf = 8;    // half the arrowhead width
    ctx.lineWidth = 1.5;
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#000";
    arrows.forEach((ar) => {
        ctx.save();
        ctx.translate(ar.x, ar.y);
        ctx.rotate(ar.angle);
        ctx.globalAlpha = Math.min(1, ar.life);
        ctx.fillStyle = ar.color;
        ctx.beginPath();
        ctx.moveTo(-half, -shaft);
        ctx.lineTo(half - headLen, -shaft);
        ctx.lineTo(half - headLen, -headHalf);
        ctx.lineTo(half, 0);
        ctx.lineTo(half - headLen, headHalf);
        ctx.lineTo(half - headLen, shaft);
        ctx.lineTo(-half, shaft);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
    });

    sprites.forEach((s) => {
        ctx.fillStyle = SPECIES[s.species].color;
        ctx.globalAlpha = 0.45 + 0.55 * Math.min(1, s.energy);
        ctx.beginPath();
        ctx.arc(s.x, s.y, 2, 0, Math.PI * 2);
        ctx.fill();
    });
    ctx.globalAlpha = 1;


    ctx.font = "13px sans-serif";
    ctx.textAlign = "center";
    popups.forEach((p) => {
        ctx.globalAlpha = Math.min(1, p.life);
        ctx.fillStyle = "#222";
        // drifts upward as it fades
        ctx.fillText(p.text, p.x, p.y - 8);
    });
    ctx.globalAlpha = 1;
    ctx.textAlign = "left";
}

function drawLine(values, max, x0, y0, w, h) {
    ctx.beginPath();
    values.forEach((v, k) => {
        const x = x0 + (k / 239) * w;
        const y = y0 + h - (v / max) * h;
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    });
    ctx.stroke();
}

// Live graph of the populations and food over time, plus event counters.
function drawHud() {
    const w = 260;
    const h = 90;
    const x0 = gameCanvas.width - w - 16;
    const y0 = 16;
    const pad = 10;

    ctx.fillStyle = "rgba(20, 20, 20, 0.8)";
    ctx.fillRect(x0 - pad, y0 - pad, w + pad * 2, h + 78);

    const maxPop = Math.max(10, ...history.map((p) => Math.max(...p.pop)));
    const maxFood = Math.max(10, ...history.map((p) => p.food));
    ctx.lineWidth = 2;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
    ctx.strokeRect(x0, y0, w, h);
    ctx.strokeStyle = "#7bd88f";
    ctx.setLineDash([4, 3]);
    drawLine(history.map((p) => p.food), maxFood, x0, y0, w, h);
    ctx.setLineDash([]);
    SPECIES.forEach((sp, i) => {
        ctx.strokeStyle = sp.color;
        drawLine(history.map((p) => p.pop[i]), maxPop, x0, y0, w, h);
    });

    const now = history[history.length - 1] || { pop: SPECIES.map(() => 0), food: 0 };
    ctx.font = "12px sans-serif";
    SPECIES.forEach((sp, i) => {
        const x = x0 + i * 38;
        ctx.fillStyle = sp.color;
        ctx.fillRect(x, y0 + h + 9, 8, 8);
        ctx.fillStyle = "#fff";
        ctx.fillText(now.pop[i], x + 11, y0 + h + 18);
    });
    ctx.fillStyle = "#fff";
    ctx.fillText(`food ${Math.round(now.food)}   fights ${stats.fights}   joins ${stats.joins}`, x0, y0 + h + 36);
    ctx.fillText(`carved ${stats.carved}   born ${stats.births}   died ${stats.deaths}`, x0, y0 + h + 54);
}

let lastTime = performance.now();

function frame(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    jitterTimer += dt;
    jitterNow = jitterTimer >= 1 / JITTER_FPS;
    if (jitterNow) jitterTimer %= 1 / JITTER_FPS;
    frameCount++;
    foodTimer += dt;
    if (foodTimer >= 1 / FOOD_FPS) {
        foodTimer = 0;
        foodDirty = true;
    }
    stepTerrain(dt);
    trailFadeTimer += dt;
    if (trailFadeTimer >= 0.5) {
        trailFadeTimer = 0;
        trailCtx.globalCompositeOperation = "destination-out";
        trailCtx.globalAlpha = 1;
        trailCtx.fillStyle = "rgba(0, 0, 0, 0.05)";
        trailCtx.fillRect(0, 0, trailCanvas.width, trailCanvas.height);
        trailCtx.globalCompositeOperation = "source-over";
        trailCtx.globalAlpha = 0.3;
    }
    stepSprites(dt);
    popups.forEach((p) => (p.life -= dt));
    popups = popups.filter((p) => p.life > 0);
    arrows.forEach((ar) => (ar.life -= dt));
    arrows = arrows.filter((ar) => ar.life > 0);
    deathMarks.forEach((d) => (d.life -= dt));
    deathMarks = deathMarks.filter((d) => d.life > 0);

    sampleTimer += dt;
    if (sampleTimer >= 0.5) {
        sampleTimer = 0;
        sample();
    }

    drawWorld();
    drawHud();
    requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
