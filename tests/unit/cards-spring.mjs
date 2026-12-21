/**
 * The card settle: a finger's release rides an underdamped spring.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/cards-spring.mjs
 *
 * Native touch snap landed on the nearest card with the browser's own curve,
 * which read as a sudden pull to the middle. On a coarse pointer the app turns
 * native snapping off and settles the nearest card that fits the pane itself
 * with `cardSpring` — from rest, quick, with a small overshoot and settle. A
 * card taller than the pane keeps its free scroll.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CARD_SPRING, cardSpring } from "../../src/lib/card-spring.ts";

const ROOT = new URL("../../", import.meta.url).pathname;
const list = readFileSync(join(ROOT, "src/components/ArticleList.svelte"), "utf8");

let failures = 0;
let checks = 0;

function check(name, ok, detail = "") {
  checks++;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

const start = cardSpring(0);
const end = cardSpring(CARD_SPRING.maxMs);
let peak = 0;
for (let t = 0; t <= CARD_SPRING.maxMs; t += 5) peak = Math.max(peak, cardSpring(t, CARD_SPRING));

check("the settle starts at rest", start === 0);
check("it is damped and underdamped enough to bounce", CARD_SPRING.damping > 0 && CARD_SPRING.damping < 1);
check("it overshoots its target and settles back", peak > 1.02 && Math.abs(end - 1) < 0.03, `peak ${peak.toFixed(3)}`);
check("it is quick", CARD_SPRING.maxMs > 200 && CARD_SPRING.maxMs <= 500);
check(
  "the list wires the settle and turns native touch snap off",
  /use:cardTouch/.test(list) &&
    /@media \(pointer: coarse\) \{\s*\.cards \{\s*scroll-snap-type: none;/.test(list),
);
check(
  "a tall card keeps its free scroll and reduced motion lands directly",
  /function settleTouchCard\(\): void \{[\s\S]{0,700}?!cardFits\(card\)[\s\S]{0,900}?prefersReducedMotion\(\)/.test(list),
);

console.log(`\n${checks} checks, ${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
