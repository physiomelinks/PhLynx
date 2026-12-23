<template>
  <!-- Only its tokens are hit -->
  <svg
    :class="['bio-species', { 'bio-species--reordering': draggingChip, 'bio-species--continuous': continuous }]"
    data-testid="bio-species"
  >
    <!-- Keyed by direction too, so a run that turns a path round runs its dashes again -->
    <g
      v-for="(path, index) in species.paths"
      :key="`${path.key}:${path.direction ?? ''}`"
      :class="[
        'bio-species-path',
        {
          'bio-species-path--moving': path.direction,
          'bio-species-path--focused': path.direction && focused?.species === path.species,
          'bio-species--dimmed': isDimmed(path.species),
        },
      ]"
      :style="{ '--species': colourOf(path.species) }"
      data-testid="bio-species-path"
      :data-protein="path.protein"
      :data-species="path.species"
      :data-direction="path.direction ?? ''"
    >
      <path v-for="(d, side) in path.legs" :key="side" class="bio-species-leg" :d="d" :stroke-width="path.width" />
      <!-- Arrowheads, sized to its width, running with the dashes but spaced further apart -->
      <template v-if="path.head">
        <template v-for="(d, side) in path.legs" :key="`arrows-${side}`">
          <path
            v-for="arrow in arrowsAlong(d, path.head)"
            :key="arrow"
            class="bio-species-arrow"
            :d="arrowShape(path.head)"
            :style="arrowStyle(d, path.head, arrow)"
          />
        </template>
      </template>
    </g>
    <!-- What a protein reads only the amount of: a faint dashed line ending in an open circle (SBGN modulation) -->
    <g
      v-for="dependence in species.dependences"
      :key="dependence.key"
      :class="[
        'bio-species-dependence',
        {
          'bio-species-dependence--focused': focused?.species === dependence.species,
          'bio-species--dimmed': isDimmed(dependence.species),
        },
      ]"
      :style="{ '--species': colourOf(dependence.species) }"
      data-testid="bio-species-dependence"
      :data-protein="dependence.protein"
      :data-node="dependence.compartment"
      :data-species="dependence.species"
    >
      <path :d="dependence.d" />
      <circle :cx="dependence.end.x" :cy="dependence.end.y" :r="dependence.end.r" />
    </g>
    <g
      v-for="token in tokens"
      :key="token.key"
      :class="[
        'bio-species-token',
        'nopan',
        'nodrag',
        {
          'bio-species-token--focused': isFocused(token),
          'bio-species-token--dragging': draggingChip === token.key,
          'bio-species--dimmed': isDimmed(token.species),
          'bio-species-token--tinted': !!chipTintOf(token),
        },
      ]"
      :style="{
        '--species': colourOf(token.species),
        '--chip-tint': chipTintOf(token) ? chipTintShare(chipTintOf(token).intensity) : undefined,
        transform: offsetOf(token),
      }"
      role="button"
      data-testid="bio-species-token"
      :data-tint="chipTintOf(token)?.intensity"
      :data-node="token.nodeId"
      :data-species="token.species"
      @click.stop="emit('token-click', token)"
      @pointerdown="emit('chip-pointerdown', $event, token)"
    >
      <title>
        {{
          `${token.label} in ${nameOf(token.nodeId)}${concentrationText(
            token,
          )}: click to plot it and the flows into it, drag to reorder`
        }}
      </title>
      <rect
        :x="token.x - token.width / 2"
        :y="token.y - token.height / 2"
        :width="token.width"
        :height="token.height"
        :rx="token.height / 2"
      />
      <text :x="token.x" :y="token.y" text-anchor="middle" dominant-baseline="central">{{ token.label }}</text>
    </g>
  </svg>
</template>

<script setup>
import { legArrows } from '../../services/bioView/speciesLayout'
import { chipTintShare } from '../../services/bioView/speciesScales'

const props = defineProps({
  /** The species as drawn: { paths, dependences } (see driftSpecies). */
  species: { type: Object, required: true },
  /** The tokens, in the order they are drawn. */
  tokens: { type: Array, required: true },
  /** The key of the chip being dragged along its row, if any. */
  draggingChip: { type: String, default: null },
  /** The species token clicked, if any: { nodeId, species }. */
  focused: { type: Object, default: null },
  /** Whether a moving path's dashes keep running (the speciesFlowContinuous setting). */
  continuous: { type: Boolean, default: false },
  /** A species' colour. */
  colourOf: { type: Function, required: true },
  /** How strongly a chip is tinted by what its compartment holds; undefined where it isn't. */
  chipTintOf: { type: Function, required: true },
  /** A compartment's name, for a token's tooltip. */
  nameOf: { type: Function, required: true },
  /** What a token's compartment holds of its species at the cursor, for its tooltip. */
  concentrationText: { type: Function, required: true },
})

const emit = defineEmits(['token-click', 'chip-pointerdown'])

/** How fast a moving path's dashes run, in px a second: a dash period (16) each 1.2s, as bio-species-flow runs them. */
const DASH_SPEED = 16 / 1.2
/** How long the dashes run when they don't run on: 4 times round bio-species-flow. */
const DASH_RUN = 4 * 1.2

/** Each leg's arrowheads, by its path and their size; a drag redraws only some legs, so the rest keep theirs. */
const legArrowsCache = new Map()
const arrowsOfLeg = (d, head) => {
  const key = `${head}:${d}`
  let arrows = legArrowsCache.get(key)
  if (!arrows) {
    if (legArrowsCache.size > 2000) legArrowsCache.clear()
    arrows = legArrows(d, head)
    legArrowsCache.set(key, arrows)
  }
  return arrows
}

/**
 * The arrowheads along a leg, by index.
 *
 * @param {string} d - The leg's SVG path.
 * @param {number} head - The arrowheads' length.
 * @returns {number[]}
 */
const arrowsAlong = (d, head) => [...Array(arrowsOfLeg(d, head).count).keys()]

/**
 * An arrowhead with its tip at the origin, pointing along x, so it rides its leg's path tip first.
 *
 * @param {number} head - Its length and width.
 * @returns {string} An SVG path.
 */
const arrowShape = (head) => `M${-head},${-head / 2} L0,0 L${-head},${head / 2} z`

/**
 * Where an arrowhead rides on its leg's track (the leg carried on under its end): each runs one gap along, at the
 * dashes' speed, to where the next one started, so they loop without a jump; at rest they sit at the ends of their
 * runs, the last wholly under the leg's end.
 *
 * @param {string} d - The leg's SVG path.
 * @param {number} head - The arrowheads' length.
 * @param {number} index - Which arrowhead along it.
 * @returns {Object} Its style.
 */
const arrowStyle = (d, head, index) => {
  const { track, gap } = arrowsOfLeg(d, head)
  const period = gap / DASH_SPEED
  return {
    offsetPath: `path('${track}')`,
    '--arrow-from': `${index * gap}px`,
    '--arrow-to': `${(index + 1) * gap}px`,
    '--arrow-runs': Math.max(1, Math.round(DASH_RUN / period)),
    animationDuration: `${period}s`,
  }
}
/** A moved token's translation from where it was laid out, as CSS. */
const offsetOf = (token) => (token.offset ? `translate(${token.offset.x}px, ${token.offset.y}px)` : undefined)

const isFocused = (token) => props.focused?.nodeId === token.nodeId && props.focused?.species === token.species
/** Whether a species is set back while another is focused. */
const isDimmed = (curie) => !!props.focused && props.focused.species !== curie
</script>

<style scoped>
/* Species mode: over the cells and regions (see STRUCTURE_Z in useBioNodes), under the proteins and their names; only
   its tokens are hit */
.bio-species {
  position: absolute;
  z-index: -5;
  overflow: visible;
  pointer-events: none;
}

.bio-species-leg {
  fill: none;
  stroke: var(--species);
  stroke-linecap: round;
  stroke-dasharray: 2 6;
  opacity: 0.55;
}

/* A path whose flow is known after a run: solid, with its dashes running the way the species goes, and arrowheads,
   fewer than the dashes, running with them along its path. The dashes and arrowheads keep running while the
   speciesFlowContinuous setting is on; off, they run a few times when the flow is shown, then rest, since an endless animation repaints the view every frame (Firefox can't run it off the main
   thread). A focused species' paths always run. */
.bio-species-path--moving > .bio-species-leg {
  stroke-linecap: butt;
  stroke-dasharray: 10 6;
  opacity: 0.9;
  animation: bio-species-flow 1.2s linear 4;
}

.bio-species-arrow {
  fill: var(--species);
  stroke: none;
  opacity: 0.9;
  offset-anchor: 0 0;
  offset-rotate: auto;
  offset-distance: var(--arrow-to);
  animation-name: bio-species-arrow-run;
  animation-timing-function: linear;
  animation-iteration-count: var(--arrow-runs);
}

.bio-species-path--focused > .bio-species-leg,
.bio-species-path--focused > .bio-species-arrow,
.bio-species--continuous .bio-species-path--moving > .bio-species-leg,
.bio-species--continuous .bio-species-path--moving > .bio-species-arrow {
  animation-iteration-count: infinite;
}

/* Nothing runs while the view is panned (paths hide while a node is dragged). */
.vue-flow__pane.dragging .bio-species-path--moving > .bio-species-leg,
.vue-flow__pane.dragging .bio-species-path--moving > .bio-species-arrow {
  animation-play-state: paused;
}

@keyframes bio-species-flow {
  to {
    stroke-dashoffset: -16;
  }
}

@keyframes bio-species-arrow-run {
  from {
    offset-distance: var(--arrow-from);
  }
  to {
    offset-distance: var(--arrow-to);
  }
}

@media (prefers-reduced-motion: reduce) {
  .bio-species-path--moving > .bio-species-leg,
  .bio-species-arrow {
    animation: none;
  }
}

/* A dependence: fainter than a path, its circle open; it firms up while its species is focused */
.bio-species-dependence path,
.bio-species-dependence circle {
  stroke: var(--species);
  stroke-width: 1.25;
  opacity: 0.45;
}

.bio-species-dependence path {
  fill: none;
  stroke-dasharray: 3 3;
}

.bio-species-dependence circle {
  fill: var(--p-content-background);
}

.bio-species-dependence--focused path,
.bio-species-dependence--focused circle {
  stroke-width: 2;
  opacity: 0.95;
}

.bio-species-token {
  pointer-events: auto;
  cursor: pointer;
}

.bio-species-token rect {
  fill: color-mix(in srgb, var(--species) 16%, var(--p-content-background));
  stroke: var(--species);
  stroke-width: 1.5;
}

/* With no species focused, a chip is as strong as what its compartment holds of its species */
.bio-species-token--tinted rect {
  fill: color-mix(in srgb, var(--species) var(--chip-tint), var(--p-content-background));
}

.bio-species-token text {
  fill: var(--p-text-color);
  font-size: 12px;
  font-weight: 600;
  user-select: none;
}

.bio-species-token--dragging {
  cursor: grabbing;
  opacity: 0.85;
}

/* While a chip is dragged, the others slide to where its drop would put them */
.bio-species--reordering .bio-species-token:not(.bio-species-token--dragging) {
  transition: transform 0.15s ease-out;
}

@media (prefers-reduced-motion: reduce) {
  .bio-species--reordering .bio-species-token:not(.bio-species-token--dragging) {
    transition: none;
  }
}

.bio-species-token:hover rect,
.bio-species-token--focused rect {
  stroke-width: 3;
}

.bio-species-token--focused rect {
  fill: color-mix(in srgb, var(--species) 32%, var(--p-content-background));
}

/* While a species is focused, the others step back */
.bio-species--dimmed {
  opacity: 0.2;
}
</style>
