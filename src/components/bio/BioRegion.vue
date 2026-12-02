<template>
  <div
    :class="[
      'bio-region',
      `bio-region--tone-${tone}`,
      edge && `bio-region--edge-${edge}`,
      {
        'bio-region--selected': selected,
        'bio-region--template': data.instance,
        'bio-region--inner': data.form === 'inner',
        'bio-region--lumen': !!lumen,
        'bio-region--lumen-across': lumen && (lumen.edge === 'top' || lumen.edge === 'bottom'),
        'bio-region--tube': data.shape === 'tube',
        'bio-region--tinting': !!tintOf,
      },
    ]"
    :style="[clipStyle, lumenStyle, tintStyle]"
    :data-tint="tintStyle ? data.tint : undefined"
    data-testid="bio-region"
    :data-site="data.site ?? undefined"
  >
    <!-- Its skin: artwork of the user's, filling it under its name; a rod's segment's, its body, clear of the neck's
         channel -->
    <svg v-if="skin" class="bio-region__skin" :width="data.width" :height="data.height" data-testid="bio-skin">
      <image
        :href="skin.href"
        :x="skinBox.x"
        :y="skinBox.y"
        :width="skinBox.width"
        :height="skinBox.height"
        :preserveAspectRatio="skin.aspect"
        :opacity="skin.opacity"
      />
    </svg>
    <BioHandles :handles="data.handles ?? []" />
    <!-- A piece of the pieces is resized from its handle -->
    <BioPieceResize v-if="data.resize && id" :node-id="id" :position="data.resize.position" />
    <span class="bio-region__label" :style="labelStyle">
      <BioPieceName :id="id" :name="data.name" />
    </span>
  </div>
</template>

<script setup>
import { computed, inject } from 'vue'
import BioHandles from './BioHandles.vue'
import BioPieceName from './BioPieceName.vue'
import BioPieceResize from './BioPieceResize.vue'
import { roundedRectPath } from '../../services/bioView/geometry'
import { tintColour } from '../../services/bioView/speciesLayout'

const props = defineProps({
  /** Its node id, for renaming it. */
  id: { type: String, default: null },
  data: { type: Object, required: true },
  selected: { type: Boolean, default: false },
})

/** Its corners' radius, as its style rounds them, where it has no clip to follow. */
const REGION_RADIUS = 12

/** The colour of a compartment with none of its own. */
const DEFAULT_TONE = 'sky'

/** The edge of the membrane the compartment lies against, as the pieces' layout gives it. */
const edge = computed(() => props.data.edge ?? null)
/** The view's `(skin) => { href, aspect, opacity } | null`: the artwork a piece's skin names, if the workspace has it. */
const skinOf = inject('bioSkinOf', () => null)
const skin = computed(() => skinOf(props.data.skin))

/**
 * Clipped to the inside of the membrane it lies within, so neither its colour nor its skin runs over the membrane's
 * rounded corners; and a microdomain round a fold leaves the fold clear, as a rod's segment leaves its neck's pockets,
 * stopping at its body's rounded end and along the channel's wall: the fold or pocket is the cell's, drawn under it.
 */
const clipStyle = computed(() => {
  const { clip, cutouts = [] } = props.data
  if (!clip && !cutouts.length) return undefined
  const keep = clip ? roundedRectPath(clip, clip.radius) : 'M -4 -4 H 100000 V 100000 H -4 Z'
  // A neck's flat pocket's hole comes as its own outline (see notchPath); a fold's is a rect rounded at its end.
  const cut = cutouts.map((hole) => ` ${hole.d ?? roundedRectPath(hole, hole.radius)}`).join('')
  const style = { clipPath: `path(evenodd, "${keep}${cut}")` }
  if (!clip) return style
  // Its corners where they are the membrane's inside's too are rounded as those are, so its outline follows the clip.
  const { width, height } = props.data
  const at = (x, y) => Math.abs(x) < 0.5 && Math.abs(y) < 0.5
  const round = (x, y) => (at(x, y) ? `${Math.min(clip.radius, width / 2, height / 2)}px` : `${REGION_RADIUS}px`)
  style.borderRadius = [
    round(clip.x, clip.y),
    round(clip.x + clip.width - width, clip.y),
    round(clip.x + clip.width - width, clip.y + clip.height - height),
    round(clip.x, clip.y + clip.height - height),
  ].join(' ')
  return style
})

/** Where its skin is drawn: all of it, or its body where it is an end of a neck's bridge (see the layout's bodyOf). */
const skinBox = computed(() => props.data.body ?? { x: 0, y: 0, width: props.data.width, height: props.data.height })

/** A fold's lumen: open at the fold's mouth, rounded at its end, as the fold is. */
const lumen = computed(() => (props.data.form === 'lumen' && props.data.lumen) || null)
const lumenStyle = computed(() => {
  if (!lumen.value) return undefined
  const { edge, radius } = lumen.value
  const end = `${Math.max(0, radius)}px`
  // Corners clockwise from the top left; the end is across from the side the fold dips in from.
  const corners = {
    top: ['0', '0', end, end],
    bottom: [end, end, '0', '0'],
    left: ['0', end, end, '0'],
    right: [end, '0', '0', end],
  }[edge]
  return corners ? { borderRadius: corners.join(' ') } : undefined
})

/** How far into its top-left corner its name reaches down, and how far along a cutout may start and still cover it. */
const NAME_CORNER = 32

/**
 * Where the layout found room for its name, clear of the compartments nested in it (see regionNameAt); else in its
 * top-left corner, starting past a cutout there, as a rod's inner segment has at its neck, which would hide it.
 */
const labelStyle = computed(() => {
  const at = props.data.nameAt
  if (at) return { position: 'absolute', left: `${at.x}px`, top: `${at.y}px`, whiteSpace: 'nowrap' }
  const corner = (props.data.cutouts ?? []).filter(
    (hole) => hole.x < NAME_CORNER && hole.y < NAME_CORNER && hole.y + hole.height > 0
  )
  const past = Math.max(0, ...corner.map((hole) => hole.x + hole.width))
  return past ? { marginLeft: `${past}px` } : undefined
})

/** The focused species' colour, which its concentration tints a compartment holding it with; null with none. */
const tintOf = inject('bioTintColour', computed(() => null))
/** Over its own colour, under its name and anything in it. */
const tintStyle = computed(() => {
  if (props.data.tint === undefined || !tintOf.value) return undefined
  const colour = tintColour(tintOf.value, props.data.tint)
  return { backgroundImage: `linear-gradient(${colour}, ${colour})` }
})

const tone = computed(() => props.data.tone || DEFAULT_TONE)
</script>

<style scoped>
.bio-region {
  position: relative;
  width: 100%;
  height: 100%;
  border-radius: 12px;
  background: color-mix(in srgb, var(--p-sky-200) 40%, transparent);
  border: 2px solid transparent;
}

.bio-region--tone-rose {
  background: color-mix(in srgb, var(--p-rose-200) 40%, transparent);
}

.bio-region--tone-teal {
  background: color-mix(in srgb, var(--p-teal-200) 45%, transparent);
}

.bio-region--tone-amber {
  background: color-mix(in srgb, var(--p-amber-200) 40%, transparent);
}

.bio-region--tone-violet {
  background: color-mix(in srgb, var(--p-violet-200) 40%, transparent);
}

.bio-region--tone-lime {
  background: color-mix(in srgb, var(--p-lime-200) 40%, transparent);
}

.bio-region--tone-slate {
  background: color-mix(in srgb, var(--p-slate-200) 40%, transparent);
}

/* Its top runs under the cells, so its name goes at the bottom, clear of their corners */
.bio-region--edge-bottom .bio-region__label {
  position: absolute;
  left: 0;
  bottom: 0;
}

/* Narrow, down a cell's side, so its name runs down it, on the outer side away from the cell */
.bio-region--edge-left .bio-region__label,
.bio-region--edge-right .bio-region__label {
  writing-mode: vertical-rl;
  padding: 12px 8px;
}

.bio-region--edge-right .bio-region__label {
  position: absolute;
  top: 0;
  right: 0;
}

.bio-region--selected {
  border-color: var(--p-primary-color);
}

/*
 * A template's compartment runs under its cells' rounded corners on one side, or on both for the gap between
 * two cells, so its name goes midway across it, where no cell covers it.
 */
.bio-region--template.bio-region--edge-top .bio-region__label,
.bio-region--template.bio-region--edge-bottom .bio-region__label {
  position: absolute;
  left: 0;
  top: 50%;
  bottom: auto;
  transform: translateY(-50%);
}

.bio-region--template.bio-region--edge-left .bio-region__label,
.bio-region--template.bio-region--edge-right .bio-region__label {
  position: absolute;
  top: 50%;
  left: 50%;
  right: auto;
  padding: 0;
  transform: translate(-50%, -50%);
  white-space: nowrap;
}

/* A microdomain lies over its cell: on the view's own background, so its colour is its own and not the cell's too */
.bio-region--inner::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  border-radius: inherit;
  background: var(--p-content-background);
}

/*
 * A fold's lumen: its colour is the fold's own, which its cell fills in, so it is drawn clear over that. Its name runs
 * along the fold, down one dipping in from a top or bottom side.
 */
.bio-region.bio-region--lumen {
  background: transparent;
}

.bio-region--lumen .bio-region__label {
  position: absolute;
  top: 50%;
  left: 50%;
  padding: 0;
  transform: translate(-50%, -50%);
  white-space: nowrap;
}

.bio-region--lumen-across .bio-region__label {
  writing-mode: vertical-rl;
}

/* While a species tints the compartments holding it, none keeps its own colour, so a tint means the same everywhere */
.bio-region.bio-region--tinting {
  background-color: var(--p-content-background);
}

/* A tube, a stretch of vessel or duct: walls along its length, open at its ends */
.bio-region--tube {
  border-radius: 0;
  border-left: 0;
  border-right: 0;
  border-top: 6px solid color-mix(in srgb, var(--p-text-muted-color) 55%, transparent);
  border-bottom: 6px solid color-mix(in srgb, var(--p-text-muted-color) 55%, transparent);
}

.bio-region--tube.bio-region--selected {
  border-top-color: var(--p-primary-color);
  border-bottom-color: var(--p-primary-color);
}

.bio-region__skin {
  position: absolute;
  top: 0;
  left: 0;
  border-radius: inherit;
  overflow: hidden;
  pointer-events: none;
}

.bio-region__label {
  position: relative;
  display: block;
  padding: 8px 12px;
  font-weight: 600;
  color: var(--p-text-muted-color);
}
</style>
