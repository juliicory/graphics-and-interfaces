const gameCanvas = document.querySelector("#game-canvas");
const ctx = gameCanvas.getContext("2d");
const bar = document.querySelector(".game-bar");
const toolBtns = document.querySelectorAll("[data-tool]");
const palette = document.querySelector("#palette");
const foodPalette = document.querySelector("#food-palette");
const clearBtn = document.querySelector("#clear-btn");
const saveBtn = document.querySelector("#save-btn");
const foodWidthInput = document.querySelector("#food-width");
const trailFadeInput = document.querySelector("#trail-fade");
const colorJitterInput = document.querySelector("#color-jitter");
const speedInput = document.querySelector("#particle-speed");
const particlesBtn = document.querySelector("#particles-toggle");
const pauseBtn = document.querySelector("#pause-btn");
const windInput = document.querySelector("#wind-strength");

// Background color.
const bgColor = "#EBE3CC";
const OBSTACLE_FILL = bgColor; // inside of the obstacle lines
const OBSTACLE_OUTLINE = "#C8C1AD"; // outline: the background, about 15% darker

// ------------------------------------------------------------
// World: a coarse grid for terrain, free-moving agents on top
// ------------------------------------------------------------

const CELL = 10;
const MAX_SPRITES = 1000;

// Tunable values: trails and food. (Particle speeds are in BOID below;
// obstacle look is with the other obstacle constants further down.)
const TRAIL_ALPHA = 0.1; // normal trail opacity
const TRAIL_FADE = 0.01; // starting value of the trail fade slider: share of trail opacity removed every 0.5s (slider range 0-0.1)
const EAT_TRAIL_ALPHA = 0.8; // trail opacity while the sprite is eating
const FOOD_FIRST = 1.0; // max food strength: added at the brush centre on a cell's first pass, fading out toward the edge (0..1)
const FOOD_BRUSH_START = 2; // starting value of the food slider: brush radius in cells (slider range 0.7-8)
const FOOD_STROKE = 0.2; // food added at the brush centre per later pass over existing food
const FOOD_OFFSET = 0.6; // width of the random circle offset within a cell, in cells
const EROSION_RATE = 0.35; // obstacle health lost per second while a sprite pushes on it (0 = never wears away)
const EAT_RATE = 0.3; // food a sprite eats per second (30% slower than the original 0.6)
const COLOR_JITTER = { hue: 25, sat: 20, light: 15 }; // widest colour variation at slider = 1: +/- degrees of hue / % points
const COLOR_JITTER_START = 1; // starting value of the colour jitter slider (0 = none, 1 = full COLOR_JITTER)
const PARTICLES_VISIBLE_START = true; // whether particles are drawn when the page loads
const SPEED_START = 1; // starting value of the particle speed slider (0 = paused, 1 = normal)
const FOOD_SPEED_BOOST = 1.1; // speed multiplier while a particle detects food and heads for it
// Fights depend on how full the world is (population / MAX_SPRITES).
const FIGHT_START = 0.5; // below this share of MAX_SPRITES nobody fights
const FIGHT_OCCASIONAL_AT = 0.8; // here fights happen only occasionally...
const FIGHT_OCCASIONAL_CHANCE = 0.25; // ...i.e. this chance per meeting (once a second per pair)
const FIGHT_TO_DEATH_AT = 1; // at a full population every meeting is a fight to the death
const SHOW_GRAPH = false; // top-right population graph and counters (temporarily hidden)
const WIND_ANGLE_START = 0; // starting wind direction, degrees (0 = east, 90 = south)
const WIND_STRENGTH_START = 0.0; // starting wind strength (0..1); the slider sets the peak the wind swells up to
const WIND_JITTER = 20; // degrees: total swing of the wind direction wobble (so +/- half of this around the chosen direction)
const WIND_PERIOD = 8; // seconds for the wind to swell from 0 to its peak and back
const WIND_FORCE = 5; // sideways push on particles at full wind (px/s^2)
const WIND_SPEED = 0.2; // at full wind: +/- this share of speed when moving with / against the wind
// Food comes in three colours. Each group of particles prefers one of them: it
// heads for its preferred colour first, and only goes for the others when its own
// is out of sight (they will still eat any colour).
const FOOD_TYPES = [
    { name: "Orange", color: "#d46719" },
    { name: "Green", color: "#128044" },
    { name: "Purple", color: "#9a2cb0" },
];
// preferred food (index into FOOD_TYPES) for each group in SPECIES order:
// red, orange -> orange; yellow, green -> green; blue, indigo, violet -> purple
const PREFERRED_FOOD = [0, 0, 1, 1, 2, 2, 2];
const OTHER_FOOD_EAT = 0.5; // eating speed on a colour that isn't the group's preferred one (1 = same speed)
const EAT_SLOW = 0.75; // after eating, a particle crawls at this share of its normal speed...
const EAT_SLOW_TIME = 1; // ...for this many seconds before it starts searching again
const FOOD_FPS = 10; // how often the food layer redraws
const ENERGY_OPACITY = true; // true: particles fade paler as their energy drops
const DEATH_FADE = 1; // seconds a dying particle takes to fade out

// Boid parameters: speeds are px/s, weights scale each steering rule.
const BOID = {
    minSpeed: 6.912, // 38.4% of the original 18
    maxSpeed: 15.36, // 38.4% of the original 40
    maxForce: 160,
    perception: 50, // px: how far a boid sees flockmates
    separation: 5, // px: personal space (also the hard minimum distance)
    sepWeight: 0.5,
    aliWeight: 0.3,
    cohWeight: 0.3,
    foodWeight: 2.5,
    wallWeight: 3,
    wander: 50, // random jitter acceleration
    attract: 1, // rad/s: original pull toward own group, turns heading toward its center
    jitterRange: 15, // px: sprites this close bias each other's jitter apart
    wobble: 3, // rad/s: random heading drift, like the original wandering movement
};
const BUCKET = BOID.perception; // spatial-grid cell size for neighbour lookups
// One color per group, in rainbow order (ROYGBIV).
const SPECIES = [
    { name: "Red", color: "#e32922" },
    { name: "Orange", color: "#ff8200" },
    { name: "Yellow", color: "#ffc60b" },
    { name: "Green", color: "#309d3f" },
    { name: "Blue", color: "#1f50b8" },
    { name: "Indigo", color: "#50006e" },
    { name: "Violet", color: "#b257d2" },
];

let cols = 0;
let rows = 0;
let wall;   // 1 where an obstacle is
let wallHp; // obstacles wear down as sprites push against them
let food;   // 0..1 amount per cell
let foodType; // which FOOD_TYPES colour each cell holds

// Paths sprites leave behind are drawn as lines onto their own layer, which
// slowly fades out, so busy routes stay visible longer.
let trailCanvas = document.createElement("canvas");
let trailCtx = trailCanvas.getContext("2d");
let trailFadeTimer = 0;
let sprites = [];
let dying = []; // particles that just died, fading out: { x, y, species, age }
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
const stats = { fights: 0, joins: 0, births: 0, deaths: 0, carved: 0 };
let history = [];
let sampleTimer = 0;

// the food slider sets how much food a cell gets on its first pass
// the particle toggle only hides the drawing; the simulation keeps running
let particlesVisible = PARTICLES_VISIBLE_START;
function showParticlesState() {
    particlesBtn.setAttribute("aria-pressed", String(particlesVisible));
    particlesBtn.classList.toggle("active", particlesVisible);
    particlesBtn.textContent = particlesVisible ? "Hide" : "Show";
}
showParticlesState();
particlesBtn.addEventListener("click", () => {
    particlesVisible = !particlesVisible;
    showParticlesState();
});

// the speed slider scales the time the particles live in: 0 pauses them completely
let speedScale = SPEED_START;
speedInput.value = SPEED_START;
let resumeSpeed = SPEED_START > 0 ? SPEED_START : 1; // speed to go back to when un-pausing

// the pause button always reflects the slider: paused exactly when speed is 0
function showPauseState() {
    const paused = speedScale === 0;
    pauseBtn.textContent = paused ? "\u25B6" : "\u275A\u275A";
    pauseBtn.setAttribute("aria-label", paused ? "Play" : "Pause");
}
showPauseState();
speedInput.addEventListener("input", () => {
    speedScale = Number(speedInput.value);
    if (speedScale > 0) resumeSpeed = speedScale;
    showPauseState();
});
// clicking pauses at the current speed, and plays again at that same speed
pauseBtn.addEventListener("click", () => {
    speedScale = speedScale > 0 ? 0 : resumeSpeed;
    speedInput.value = speedScale;
    showPauseState();
});

let colorJitter = COLOR_JITTER_START;
colorJitterInput.value = COLOR_JITTER_START;
colorJitterInput.addEventListener("input", () => {
    colorJitter = Number(colorJitterInput.value);
});

let trailFade = TRAIL_FADE;
trailFadeInput.value = TRAIL_FADE;
trailFadeInput.addEventListener("input", () => {
    trailFade = Number(trailFadeInput.value);
});

// the food slider sets how wide the food brush is
let foodRadius = FOOD_BRUSH_START;
let foodColor = 0; // index into FOOD_TYPES, chosen from the food colour menu
foodWidthInput.value = FOOD_BRUSH_START;
foodWidthInput.addEventListener("input", () => {
    foodRadius = Number(foodWidthInput.value);
});

function resize() {
    const old = { cols, rows, wall, wallHp, food, foodType };

    // the side bar floats over the world, which fills the whole window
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
    trailCtx.globalAlpha = TRAIL_ALPHA; // paths are a see-through version of the group color
    cols = Math.floor(gameCanvas.width / CELL);
    rows = Math.floor(gameCanvas.height / CELL);

    wall = new Uint8Array(cols * rows);
    wallHp = new Float32Array(cols * rows);
    food = new Float32Array(cols * rows);
    foodType = new Uint8Array(cols * rows);

    if (old.wall) {
        for (let y = 0; y < Math.min(rows, old.rows); y++) {
            for (let x = 0; x < Math.min(cols, old.cols); x++) {
                const i = y * cols + x;
                const j = y * old.cols + x;
                wall[i] = old.wall[j];
                wallHp[i] = old.wallHp[j];
                food[i] = old.food[j];
                foodType[i] = old.foodType[j];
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

// Each brush with a colour choice has a popup menu that slides out beside its button:
// the Particles brush picks a group colour, the Food brush picks a food colour.
const popups = { group: palette, food: foodPalette };
let currentPopup = null; // which popup is open ("group", "food" or null)
function openPopup(name) {
    currentPopup = name;
    // open toward the side of the bar that has room on screen
    const flip = bar.getBoundingClientRect().right + 270 > window.innerWidth;
    Object.entries(popups).forEach(([key, el]) => {
        el.classList.toggle("flip", flip);
        el.classList.toggle("open", key === name);
        document.querySelector(`[data-tool="${key}"]`).setAttribute("aria-expanded", String(key === name));
    });
}

// Drag the side bar anywhere on screen by grabbing its background (not a control).
let barDrag = null;
bar.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button, input, canvas, .palette")) return;
    const r = bar.getBoundingClientRect();
    barDrag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    bar.setPointerCapture(e.pointerId);
    bar.classList.add("dragging");
});
bar.addEventListener("pointermove", (e) => {
    if (!barDrag) return;
    placeBar(e.clientX - barDrag.dx, e.clientY - barDrag.dy);
});
function endBarDrag() {
    barDrag = null;
    bar.classList.remove("dragging");
}
bar.addEventListener("pointerup", endBarDrag);
bar.addEventListener("pointercancel", endBarDrag);

// move the bar, keeping it fully inside the window
function placeBar(x, y) {
    const maxX = Math.max(0, window.innerWidth - bar.offsetWidth);
    const maxY = Math.max(0, window.innerHeight - bar.offsetHeight);
    bar.style.left = Math.max(0, Math.min(maxX, x)) + "px";
    bar.style.top = Math.max(0, Math.min(maxY, y)) + "px";
    bar.style.maxHeight = window.innerHeight + "px";
    if (currentPopup) openPopup(currentPopup);
}
window.addEventListener("resize", () => {
    const r = bar.getBoundingClientRect();
    placeBar(r.left, r.top);
});

toolBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
        const name = btn.dataset.tool;
        if (popups[name] && tool === name) {
            // already the active brush: pressing again just opens / closes the colour menu
            openPopup(currentPopup === name ? null : name);
            return;
        }
        tool = tool === name ? null : name;
        // choosing a brush with colours slides its menu out (the last colour stays selected)
        openPopup(popups[tool] ? tool : null);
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
        openPopup(null);
    });
    palette.appendChild(btn);
    return btn;
});

function showSpecies() {
    swatches.forEach((b, i) => b.classList.toggle("active", i === species));
}
showSpecies();

// Food palette: one swatch per food colour; the selected one is painted by the Food brush.
const foodSwatches = FOOD_TYPES.map((f, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "swatch";
    btn.title = f.name;
    btn.setAttribute("aria-label", `${f.name} food`);
    btn.style.background = f.color;
    btn.addEventListener("click", () => {
        foodColor = i;
        showFoodColor();
        openPopup(null);
    });
    foodPalette.appendChild(btn);
    return btn;
});

function showFoodColor() {
    foodSwatches.forEach((b, i) => b.classList.toggle("active", i === foodColor));
}
showFoodColor();

// Save the world as it looks right now (background, trails, food, obstacles and particles) as a PNG.
saveBtn.addEventListener("click", () => {
    gameCanvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        a.href = url;
        a.download = `week-8-${stamp}.png`;
        a.click();
        URL.revokeObjectURL(url);
    }, "image/png");
});

clearBtn.addEventListener("click", () => {
    wall.fill(0);
    wallHp.fill(0);
    food.fill(0);
    trailCtx.clearRect(0, 0, trailCanvas.width, trailCanvas.height);
    sprites = [];
    dying = [];
    obstacleLines = [];
    obstacleDirty = foodDirty = true;
    history = [];
    Object.keys(stats).forEach((k) => (stats[k] = 0));
});

function newSprite(x, y, sp, energy = 0.8) {
    const a = Math.random() * Math.PI * 2;
    const v = BOID.minSpeed + Math.random() * (BOID.maxSpeed - BOID.minSpeed);
    return {
        x: Math.max(0, Math.min(cols * CELL - 1, x)),
        y: Math.max(0, Math.min(rows * CELL - 1, y)),
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        species: sp,
        energy,
        cool: 0,
        stuck: 0,
        // bold sprites don't dodge obstacles, so they are the ones that carve paths
        bold: Math.random() < 0.3,
        side: Math.random() < 0.5 ? 1 : -1,
        // fixed random colour offsets (-1..1), so each particle keeps its own shade
        jh: Math.random() * 2 - 1,
        js: Math.random() * 2 - 1,
        jl: Math.random() * 2 - 1,
    };
}

function hexToHsl(hex) {
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    if (d === 0) return { h: 0, s: 0, l: l * 100 };
    const s = d / (1 - Math.abs(2 * l - 1));
    let h;
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return { h: (h * 60 + 360) % 360, s: s * 100, l: l * 100 };
}
SPECIES.forEach((sp) => (sp.hsl = hexToHsl(sp.color)));

// A particle's own shade of its group colour (cached until it changes group).
function spriteColor(s) {
    if (s.colSp !== s.species || s.colAmt !== colorJitter) {
        const { h, s: sat, l } = SPECIES[s.species].hsl;
        const k = colorJitter;
        const hh = (h + s.jh * COLOR_JITTER.hue * k + 360) % 360;
        const ss = Math.max(0, Math.min(100, sat + s.js * COLOR_JITTER.sat * k));
        const ll = Math.max(0, Math.min(100, l + s.jl * COLOR_JITTER.light * k));
        s.col = `hsl(${hh}, ${ss}%, ${ll}%)`;
        s.colSp = s.species;
        s.colAmt = colorJitter;
    }
    return s.col;
}

function spawn(x, y, sp) {
    if (sprites.length >= MAX_SPRITES) return null;
    const s = newSprite(x, y, sp);
    sprites.push(s);
    return s;
}

// Paint terrain / erase in a small round brush around a pixel position.
// Food brush: a soft round brush that builds up as it travels. Each step adds
// food in proportion to how far the brush moved and how close the cell is to
// the centre (linear fade to the edge), so a straight sweep through the middle
// of empty ground leaves FOOD_FIRST there, and every later sweep (or scribble)
// over it adds FOOD_STROKE more, up to 1. `step` is the distance moved, in px.
function paintFood(px, py, step) {
    if (FOOD_FIRST <= 0) return;
    const rho = (foodRadius + 1) * CELL; // brush reaches this far from the centre
    const reach = Math.ceil(foodRadius) + 1;
    const cx = Math.floor(px / CELL);
    const cy = Math.floor(py / CELL);
    for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
            const x = cx + dx;
            const y = cy + dy;
            if (!inGrid(x, y)) continue;
            const i = y * cols + x;
            if (wall[i]) continue;
            const d = Math.hypot((x + 0.5) * CELL - px, (y + 0.5) * CELL - py);
            const fall = 1 - d / rho;
            if (fall <= 0) continue;
            const k = (fall * step) / rho;
            foodType[i] = foodColor; // painting over other food turns it into the chosen colour
            if (food[i] < FOOD_FIRST) food[i] = Math.min(FOOD_FIRST, food[i] + FOOD_FIRST * k);
            else food[i] = Math.min(1, food[i] + FOOD_STROKE * k);
        }
    }
}

function paint(px, py, step = CELL / 2) {
    obstacleDirty = foodDirty = true;
    if (tool === "food") {
        paintFood(px, py, step);
        return;
    }
    const cx = Math.floor(px / CELL);
    const cy = Math.floor(py / CELL);
    const r = tool === "obstacle" ? 1 : 2;
    const reach = r;
    for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
            if (dx * dx + dy * dy > r * r + 1) continue;
            const x = cx + dx;
            const y = cy + dy;
            if (!inGrid(x, y)) continue;
            const i = y * cols + x;
            if (tool === "obstacle") {
                wall[i] = 1;
                wallHp[i] = 1;
                food[i] = 0;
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
        paint(x0 + ((x1 - x0) * k) / steps, y0 + ((y1 - y0) * k) / steps, dist / steps);
    }
}

// Wind: a vector with a direction (set by dragging the compass arrow) and a
// strength (set by the slider). x / y are the unit direction it blows toward.
const wind = { angle: (WIND_ANGLE_START * Math.PI) / 180, strength: WIND_STRENGTH_START, now: 0, phase: 0, jit: 0, dir: 0, time: 0, x: 1, y: 0 };
// `strength` is the peak chosen on the slider; `now` is what is blowing right now,
// swelling smoothly between 0 and the peak.
// `angle` is the chosen direction; `dir` adds the jitter and is what actually blows
function updateWind() {
    wind.dir = wind.angle + wind.jit;
    wind.x = Math.cos(wind.dir);
    wind.y = Math.sin(wind.dir);
}
updateWind();
windInput.value = wind.strength;
windInput.addEventListener("input", () => {
    wind.strength = Number(windInput.value);
});

// The compass is its own small canvas in the side bar. Drag the arrow to turn the wind.
const compassCanvas = document.querySelector("#compass");
const compassCtx = compassCanvas.getContext("2d");
const COMPASS_SIZE = 100; // css px
const COMPASS_R = 38;
const dpr = window.devicePixelRatio || 1;
compassCanvas.width = COMPASS_SIZE * dpr;
compassCanvas.height = COMPASS_SIZE * dpr;
compassCtx.scale(dpr, dpr);

let draggingCompass = false;
function setWindFromPointer(e) {
    const r = compassCanvas.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    if (Math.hypot(dx, dy) < 2) return;
    wind.angle = Math.atan2(dy, dx);
    updateWind();
}
compassCanvas.addEventListener("pointerdown", (e) => {
    compassCanvas.setPointerCapture(e.pointerId);
    draggingCompass = true;
    setWindFromPointer(e);
});
compassCanvas.addEventListener("pointermove", (e) => {
    if (draggingCompass) setWindFromPointer(e);
});
compassCanvas.addEventListener("pointerup", () => (draggingCompass = false));
compassCanvas.addEventListener("pointercancel", () => (draggingCompass = false));

// pointer position in canvas coordinates (the canvas sits to the right of the side bar)
function pt(e) {
    const r = gameCanvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
}

gameCanvas.addEventListener("pointerdown", (e) => {
    openPopup(null); // just start drawing with the colour that is already selected
    if (!tool) return;
    gameCanvas.setPointerCapture(e.pointerId);
    painting = true;
    travelled = 0;
    last = { x: pt(e).x, y: pt(e).y };
    apply(last.x, last.y);
});

gameCanvas.addEventListener("pointermove", (e) => {
    if (!painting) return;
    if (tool === "group") {
        // spawn a group every SPAWN_SPACING pixels of drag
        travelled += Math.hypot(pt(e).x - last.x, pt(e).y - last.y);
        if (travelled >= SPAWN_SPACING) {
            travelled = 0;
            apply(pt(e).x, pt(e).y);
        }
    } else {
        paintLine(last.x, last.y, pt(e).x, pt(e).y);
    }
    last = { x: pt(e).x, y: pt(e).y };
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

// Heading toward the most attractive nearby food, or null.
function foodHeading(s) {
    const cx = Math.floor(s.x / CELL);
    const cy = Math.floor(s.y / CELL);
    const pref = PREFERRED_FOOD[s.species];
    // best-scoring cell of the preferred colour, and of any other colour
    let bestPref = 0, px = 0, py = 0;
    let bestOther = 0, ox = 0, oy = 0;
    for (let dy = -5; dy <= 5; dy++) {
        for (let dx = -5; dx <= 5; dx++) {
            const x = cx + dx;
            const y = cy + dy;
            if (!inGrid(x, y)) continue;
            const i = y * cols + x;
            if (wall[i] || food[i] < 0.05) continue;
            const score = food[i] / (1 + (dx * dx + dy * dy) * 0.15);
            if (foodType[i] === pref) {
                if (score > bestPref) {
                    bestPref = score;
                    px = x;
                    py = y;
                }
            } else if (score > bestOther) {
                bestOther = score;
                ox = x;
                oy = y;
            }
        }
    }
    // the preferred colour wins whenever any is in range
    const useBest = bestPref ? [px, py] : bestOther ? [ox, oy] : null;
    if (!useBest) return null;
    return Math.atan2((useBest[1] + 0.5) * CELL - s.y, (useBest[0] + 0.5) * CELL - s.x);
}

// Sprites of different species meet: they either fight or, if one is
// starving, it may defect and join the other population.
// Chance that two particles of different groups fight when they meet, from the
// current population: 0 below FIGHT_START, rising to FIGHT_OCCASIONAL_CHANCE at
// FIGHT_OCCASIONAL_AT, then to 1 at FIGHT_TO_DEATH_AT.
function fightChance() {
    const p = sprites.length / MAX_SPRITES;
    if (p < FIGHT_START) return 0;
    if (p < FIGHT_OCCASIONAL_AT) {
        return (FIGHT_OCCASIONAL_CHANCE * (p - FIGHT_START)) / (FIGHT_OCCASIONAL_AT - FIGHT_START);
    }
    if (p >= FIGHT_TO_DEATH_AT) return 1;
    return (
        FIGHT_OCCASIONAL_CHANCE +
        ((1 - FIGHT_OCCASIONAL_CHANCE) * (p - FIGHT_OCCASIONAL_AT)) / (FIGHT_TO_DEATH_AT - FIGHT_OCCASIONAL_AT)
    );
}

function meet(a, b) {
    const chance = fightChance();
    if (chance === 0) return;
    if (Math.random() >= chance) {
        a.cool = b.cool = 1; // no fight this time; they ignore each other for a second
        return;
    }
    const toDeath = sprites.length >= MAX_SPRITES * FIGHT_TO_DEATH_AT;
    const weak = a.energy < 0.3 ? a : b.energy < 0.3 ? b : null;
    if (!toDeath && weak && Math.random() < 0.5) {
        weak.species = weak === a ? b.species : a.species;
        weak.cool = 2;
        stats.joins++;
        return;
    }
    const powerA = a.energy * (0.7 + Math.random() * 0.6);
    const powerB = b.energy * (0.7 + Math.random() * 0.6);
    const [winner, loser] = powerA >= powerB ? [a, b] : [b, a];
    loser.energy = toDeath ? 0 : loser.energy - 0.5;
    winner.energy -= 0.15;
    a.cool = b.cool = 1;
    stats.fights++;
}

// Adds a boid steering force: accelerate toward moving at maxSpeed along (dx, dy).
const accel = { x: 0, y: 0 };
let speedMul = 1; // speed multiplier for the particle being updated (food boost)
function steer(s, dx, dy, weight) {
    const m = Math.hypot(dx, dy);
    if (m === 0) return;
    accel.x += ((dx / m) * BOID.maxSpeed * speedMul - s.vx) * weight;
    accel.y += ((dy / m) * BOID.maxSpeed * speedMul - s.vy) * weight;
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
        // faster while food is detected and the particle is heading for it
        // after eating a particle crawls for a moment before it starts searching again
        const slowed = s.slow > 0;
        if (slowed) s.slow -= dt;
        speedMul = slowed ? EAT_SLOW : s.fh !== undefined && s.fh !== null ? FOOD_SPEED_BOOST : 1;
        // wind: faster with it at your back, slower against it
        if (wind.now > 0) {
            const along = (s.vx * wind.x + s.vy * wind.y) / (Math.hypot(s.vx, s.vy) || 1);
            speedMul *= 1 + WIND_SPEED * wind.now * along;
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
        const chasing = heading !== null && s.energy < 1.2 && !slowed;
        if (heading !== null && !slowed) {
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
        accel.x += wind.x * WIND_FORCE * wind.now;
        accel.y += wind.y * WIND_FORCE * wind.now;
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
        const clamped = Math.max(BOID.minSpeed * speedMul, Math.min(BOID.maxSpeed * speedMul, v));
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
        let eating = false;
        if (food[here] > 0) {
            eating = true;
            s.slow = EAT_SLOW_TIME;
            const rate = foodType[here] === PREFERRED_FOOD[s.species] ? EAT_RATE : EAT_RATE * OTHER_FOOD_EAT;
            const eat = Math.min(food[here], rate * dt);
            food[here] -= eat;
            s.energy += eat * 0.8;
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
                wallHp[next] -= EROSION_RATE * dt;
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
                    // the line is stronger while the sprite is eating
                    if (eating) trailCtx.globalAlpha = EAT_TRAIL_ALPHA;
                    trailCtx.beginPath();
                    trailCtx.moveTo(s.tx, s.ty);
                    trailCtx.lineTo(nx, ny);
                    trailCtx.stroke();
                    trailCtx.globalAlpha = TRAIL_ALPHA;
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
        }
        s.energy = Math.min(s.energy, 1.6);
    });

    const before = sprites.length;
    sprites = sprites.filter((s) => {
        if (s.energy > 0) return true;
        dying.push({ x: s.x, y: s.y, color: spriteColor(s), age: 0 });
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
    [[OBSTACLE_OUTLINE, "outer"], [OBSTACLE_FILL, "inner"]].forEach(([color, key]) => {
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

// Stable pseudo-random number in [0, 1) from an integer, so each food circle
// keeps its offset from frame to frame.
function hash01(n) {
    let h = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const FOOD_RGB = FOOD_TYPES.map((f) => {
    const n = parseInt(f.color.slice(1), 16);
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
});

function renderFood() {
    foodCtx.clearRect(0, 0, foodCanvas.width, foodCanvas.height);
    for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
            const i = y * cols + x;
            if (!wall[i] && food[i] > 0) {
                // a circle centred in the cell, sized directly by the food amount
                const radius = (CELL / 2) * food[i];
                // fixed slight random offset per cell so the grid isn't visible
                const ox = (hash01(i) - 0.5) * FOOD_OFFSET * CELL;
                const oy = (hash01(i + 7919) - 0.5) * FOOD_OFFSET * CELL;
                const rgb = FOOD_RGB[foodType[i]];
                foodCtx.fillStyle = `rgba(${rgb}, ${Math.min(1, 0.1 + 0.9 * food[i])})`;
                foodCtx.beginPath();
                foodCtx.arc(x * CELL + CELL / 2 + ox, y * CELL + CELL / 2 + oy, radius, 0, Math.PI * 2);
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

    if (particlesVisible) sprites.forEach((s) => {
        ctx.fillStyle = spriteColor(s);
        ctx.globalAlpha = ENERGY_OPACITY ? 0.45 + 0.55 * Math.min(1, s.energy) : 1;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 2, 0, Math.PI * 2);
        ctx.fill();
    });
    if (particlesVisible) dying.forEach((d) => {
        ctx.fillStyle = d.color;
        ctx.globalAlpha = 1 - d.age / DEATH_FADE;
        ctx.beginPath();
        ctx.arc(d.x, d.y, 2, 0, Math.PI * 2);
        ctx.fill();
    });
    ctx.globalAlpha = 1;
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

// Draws the compass in the side bar: the arrow points where the wind blows, and
// is longer the stronger the wind is.
function drawCompass() {
    const g = compassCtx;
    const c = { x: COMPASS_SIZE / 2, y: COMPASS_SIZE / 2 };
    const R = COMPASS_R;
    g.clearRect(0, 0, COMPASS_SIZE, COMPASS_SIZE);
    // frosted-glass face, matching the rest of the UI
    const face = g.createLinearGradient(0, c.y - R - 10, 0, c.y + R + 10);
    face.addColorStop(0, "rgba(255, 255, 255, 0.9)");
    face.addColorStop(1, "rgba(255, 255, 255, 0.55)");
    g.fillStyle = face;
    g.beginPath();
    g.arc(c.x, c.y, R + 10, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = "rgba(255, 255, 255, 0.9)";
    g.lineWidth = 2;
    g.beginPath();
    g.arc(c.x, c.y, R + 10, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = "rgba(86, 148, 198, 0.5)";
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(c.x, c.y, R, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = "#235272";
    g.font = "600 11px 'Segoe UI', system-ui, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("N", c.x, c.y - R + 9);
    g.fillText("S", c.x, c.y + R - 9);
    g.fillText("E", c.x + R - 9, c.y);
    g.fillText("W", c.x - R + 9, c.y);

    // fixed length: the arrow shows the direction the wind blows right now, jitter included
    const len = R * 0.75;
    const tx = c.x + wind.x * len;
    const ty = c.y + wind.y * len;
    g.strokeStyle = "#0d9c82";
    g.fillStyle = "#0d9c82";
    g.lineWidth = 3;
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(c.x, c.y);
    g.lineTo(tx, ty);
    g.stroke();
    const head = 8;
    g.beginPath();
    g.moveTo(tx, ty);
    g.lineTo(tx - Math.cos(wind.dir - 0.45) * head, ty - Math.sin(wind.dir - 0.45) * head);
    g.lineTo(tx - Math.cos(wind.dir + 0.45) * head, ty - Math.sin(wind.dir + 0.45) * head);
    g.closePath();
    g.fill();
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
    trailFadeTimer += dt;
    if (trailFadeTimer >= 0.5) {
        trailFadeTimer = 0;
        trailCtx.globalCompositeOperation = "destination-out";
        trailCtx.globalAlpha = 1;
        trailCtx.fillStyle = `rgba(0, 0, 0, ${trailFade})`;
        trailCtx.fillRect(0, 0, trailCanvas.width, trailCanvas.height);
        trailCtx.globalCompositeOperation = "source-over";
        trailCtx.globalAlpha = TRAIL_ALPHA;
    }
    // the wind swells and fades on the same clock as the particles (so it pauses with them)
    wind.phase = (wind.phase + (dt * speedScale * Math.PI * 2) / WIND_PERIOD) % (Math.PI * 2);
    wind.now = wind.strength * (0.5 - 0.5 * Math.cos(wind.phase));
    // slow, uneven wobble of the direction (two mixed sine waves, always within +/- WIND_JITTER / 2)
    wind.time += dt * speedScale;
    wind.jit = ((WIND_JITTER / 2 * Math.PI) / 180) * (0.6 * Math.sin(wind.time * 1.3) + 0.4 * Math.sin(wind.time * 2.9 + 1.7));
    updateWind();
    if (speedScale > 0) stepSprites(dt * speedScale);
    dying.forEach((d) => (d.age += dt));
    dying = dying.filter((d) => d.age < DEATH_FADE);

    sampleTimer += dt;
    if (sampleTimer >= 0.5) {
        sampleTimer = 0;
        sample();
    }

    drawWorld();
    if (SHOW_GRAPH) drawHud();
    drawCompass();
    requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
