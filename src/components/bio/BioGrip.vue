<template>
  <!-- A grip on a piece that is no node of its own: a fold's far end, a tube's end or its bend, the far edge of a
       docked compartment or either end of its stretch of a side, or the far cell's side of a gap between two cells -->
  <div
    :class="['bio-grip', `bio-grip--${data.grip}`, { 'bio-grip--selected': selected }]"
    :title="TITLES[data.grip]"
    data-testid="bio-grip"
    :data-grip="data.grip"
    :data-piece="data.piece"
  ></div>
</template>

<script setup>
defineProps({
  data: { type: Object, required: true },
  // A fold's grip can be selected, to delete the fold with the keyboard.
  selected: { type: Boolean, default: false },
})

const TITLES = {
  fold: 'Drag to move the fold along its side, or change how deep it is; click to select it, and Delete removes it',
  bend: 'Drag to bend the tube through here',
  start: 'Upstream end: drag onto another compartment to join this end of the tube to it',
  end: 'Downstream end: drag onto another compartment to join this end of the tube to it',
  reach: 'Drag to set how far the compartment reaches, or onto another membrane or fold to dock it there too',
  gap: 'Drag to move the cell across the gap, widening or narrowing it',
  from: 'Drag along the membrane to shorten or lengthen the compartment from this end',
  to: 'Drag along the membrane to shorten or lengthen the compartment from this end',
}
</script>

<style scoped>
.bio-grip {
  width: 100%;
  height: 100%;
  border: 2px solid var(--p-primary-color);
  border-radius: 50%;
  background: var(--p-content-background);
  cursor: grab;
  opacity: 0.55;
  transition: opacity 0.15s;
}

.bio-grip:hover {
  opacity: 1;
}

.bio-grip--selected {
  opacity: 1;
  background: var(--p-primary-color);
}

/* A compartment's far edge: a bar along it. */
.bio-grip--reach {
  border-radius: 4px;
}

/* A gap's: filled, as it moves a whole cell. */
.bio-grip--gap {
  border-radius: 4px;
  background: var(--p-primary-color);
}

/* The ends of a compartment's stretch of its side: a diamond, as they move along the side. */
.bio-grip--from,
.bio-grip--to {
  border-radius: 2px;
  transform: rotate(45deg) scale(0.85);
}

/* A tube's ends are joined to compartments: square, to tell them from its bend. */
.bio-grip--start,
.bio-grip--end {
  border-radius: 3px;
}
</style>
