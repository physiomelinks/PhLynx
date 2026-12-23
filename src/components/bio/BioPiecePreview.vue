<template>
  <svg class="bio-piece-preview" data-testid="bio-piece-preview">
    <template v-for="(mark, index) in preview.highlights" :key="`target-${index}`">
      <line
        v-if="mark.type === 'line'"
        class="bio-piece-preview__target bio-piece-preview__target--line"
        :x1="mark.from.x"
        :y1="mark.from.y"
        :x2="mark.to.x"
        :y2="mark.to.y"
      />
      <rect v-else class="bio-piece-preview__target" v-bind="mark.rect" rx="12" />
    </template>
    <template v-for="(ghost, index) in preview.ghosts" :key="`ghost-${index}`">
      <!-- A flow tube between compartments apart: the vessel it is drawn as, not a card's room -->
      <BioConduit
        v-if="ghost.type === 'conduit'"
        :points="ghost.points"
        ghost
        data-testid="bio-piece-ghost"
        :data-kind="ghost.kind"
      />
      <!-- A tube whose ends touch: the joint it is drawn as, in its room -->
      <g
        v-else-if="ghost.type === 'joint'"
        :transform="`translate(${ghost.rect.x} ${ghost.rect.y})`"
        data-testid="bio-piece-ghost"
        :data-kind="ghost.kind"
      >
        <BioJointSymbol :kind="ghost.joint" :width="ghost.rect.width" :height="ghost.rect.height" ghost />
      </g>
      <polyline
        v-else-if="ghost.type === 'path'"
        class="bio-piece-preview__way"
        :points="ghost.points.map((point) => `${point.x},${point.y}`).join(' ')"
      />
      <!-- A compartment or cell already there, grown to fit what is added: the room it gains, its new outline -->
      <g v-else-if="ghost.type === 'grows'" data-testid="bio-piece-ghost-grown" :data-kind="ghost.kind">
        <mask :id="`bio-ghost-grown-${index}`" maskUnits="userSpaceOnUse" v-bind="EVERYWHERE">
          <path :d="roundedRectPath(ghost.rect, cornerOf(ghost))" fill="white" />
          <path :d="roundedRectPath(ghost.was, cornerOf(ghost))" fill="black" />
        </mask>
        <rect class="bio-piece-preview__grows" v-bind="ghost.rect" :mask="`url(#bio-ghost-grown-${index})`" />
        <path class="bio-piece-preview__outline" :d="roundedRectPath(ghost.rect, cornerOf(ghost))" />
      </g>
      <!-- A compartment or cell pushed out of the way of one that grows: where it goes -->
      <path
        v-else-if="ghost.type === 'moves'"
        class="bio-piece-preview__moved"
        :d="roundedRectPath(ghost.rect, cornerOf(ghost))"
        data-testid="bio-piece-ghost-moved"
        :data-kind="ghost.kind"
      />
      <!-- A membrane round what is there: the room the cell adds, the corners it rounds off, and its band -->
      <g v-else-if="ghost.was" data-testid="bio-piece-ghost" :data-kind="ghost.kind" :data-grows="ghost.grows">
        <mask :id="`bio-ghost-grows-${index}`" maskUnits="userSpaceOnUse" v-bind="EVERYWHERE">
          <path :d="roundedRectPath(ghost.rect, CELL_RADIUS)" fill="white" />
          <rect v-bind="ghost.was" rx="12" fill="black" />
        </mask>
        <mask :id="`bio-ghost-trims-${index}`" maskUnits="userSpaceOnUse" v-bind="EVERYWHERE">
          <rect v-bind="ghost.was" rx="12" fill="white" />
          <path :d="roundedRectPath(ghost.rect, CELL_RADIUS)" fill="black" />
        </mask>
        <rect
          class="bio-piece-preview__grows"
          v-bind="ghost.rect"
          :mask="`url(#bio-ghost-grows-${index})`"
          data-testid="bio-piece-ghost-grows"
        />
        <rect
          class="bio-piece-preview__trims"
          v-bind="ghost.was"
          rx="12"
          :mask="`url(#bio-ghost-trims-${index})`"
          data-testid="bio-piece-ghost-trims"
        />
        <path
          class="bio-piece-preview__band"
          :d="roundedRectPath(ghost.rect, CELL_RADIUS)"
          :style="{ strokeWidth: 2 * MEMBRANE_BAND_HALF }"
        />
        <path class="bio-piece-preview__outline" :d="roundedRectPath(ghost.rect, CELL_RADIUS)" />
      </g>
      <rect
        v-else
        :class="['bio-piece-preview__ghost', `bio-piece-preview__ghost--${ghost.kind}`]"
        v-bind="ghost.rect"
        :rx="ghost.kind === 'cell' ? CELL_RADIUS : 10"
        data-testid="bio-piece-ghost"
        :data-kind="ghost.kind"
      />
    </template>
  </svg>
</template>

<script setup>
import BioConduit from './BioConduit.vue'
import BioJointSymbol from './BioJointSymbol.vue'
import { EVERYWHERE, MEMBRANE_BAND_HALF, roundedRectPath } from '../../services/bioView/geometry'
import { CELL_RADIUS } from '../../services/bioView/metrics'

defineProps({
  /** What the carried piece would do where the pointer is: { highlights, ghosts } (see previewOf in BioFlow). */
  preview: { type: Object, required: true },
})

/** How round a ghost's corners are drawn: a cell's as a cell's, a compartment's as its target outline's. */
const cornerOf = (ghost) => (ghost.kind === 'cell' ? CELL_RADIUS : 12)
</script>

<style scoped>
/* A carried piece's preview: what it would go on, solid, and where it would be drawn, a dashed ghost. */
.bio-piece-preview {
  position: absolute;
  overflow: visible;
  pointer-events: none;
}

.bio-piece-preview__target {
  fill: none;
  stroke: var(--bio-drop-active);
  stroke-width: 2;
  opacity: 0.7;
}

.bio-piece-preview__target--line {
  stroke-width: 8;
  stroke-linecap: round;
  opacity: 0.5;
}

.bio-piece-preview__ghost {
  fill: color-mix(in srgb, var(--bio-drop-active) 12%, transparent);
  stroke: var(--bio-drop-active);
  stroke-width: 2;
  stroke-dasharray: 8 5;
}

/* A membrane round what is there: the room it adds, shaded; the corners it rounds off, hatched out; its band. */
.bio-piece-preview__grows {
  fill: color-mix(in srgb, var(--bio-drop-active) 22%, transparent);
}

.bio-piece-preview__trims {
  fill: color-mix(in srgb, var(--p-text-muted-color) 30%, transparent);
}

.bio-piece-preview__moved {
  fill: color-mix(in srgb, var(--p-text-muted-color) 10%, transparent);
  stroke: var(--p-text-muted-color);
  stroke-width: 1.5;
  stroke-dasharray: 6 4;
}

.bio-piece-preview__band {
  fill: none;
  stroke: color-mix(in srgb, var(--bio-drop-active) 25%, transparent);
}

.bio-piece-preview__outline {
  fill: none;
  stroke: var(--bio-drop-active);
  stroke-width: 2;
  stroke-dasharray: 8 5;
}

.bio-piece-preview__way {
  fill: none;
  stroke: var(--bio-drop-active);
  stroke-width: 3;
  stroke-dasharray: 8 5;
}
</style>
