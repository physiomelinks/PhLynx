<template>
  <!-- A module in a link's joint, drawn as the joint itself, named below it -->
  <div
    :class="['bio-joint', { 'bio-joint--selected': selected, 'bio-joint--broken': data.broken }]"
    data-testid="bio-joint"
  >
    <BioHandles :handles="data.handles ?? []" />
    <BioBrokenBadge v-if="data.broken" :name="data.name" />
    <!-- A conduit's module is its vessel, along its tube's whole way -->
    <BioConduit v-if="data.joint === 'conduit'" :points="data.points" :tone="data.tone" :selected="selected" />
    <BioJointSymbol v-else :kind="data.joint" :skin="data.jointSkin" :width="data.width" :height="data.height" :tone="data.tone" :vertical="!!data.vertical" :reverse="!!data.reverse" :selected="selected" />
    <span :class="['bio-name-tag', 'bio-joint__name', { 'bio-joint__name--beside': data.beside, 'bio-joint__name--above': data.nameAbove }]"><BioPieceName :id="id" :name="data.name" /></span>
  </div>
</template>

<script setup>
import BioBrokenBadge from './BioBrokenBadge.vue'
import BioConduit from './BioConduit.vue'
import BioHandles from './BioHandles.vue'
import BioJointSymbol from './BioJointSymbol.vue'
import BioPieceName from './BioPieceName.vue'

defineProps({
  id: { type: String, default: null },
  data: { type: Object, required: true },
  selected: { type: Boolean, default: false },
})
</script>

<style scoped>
.bio-joint {
  position: relative;
  width: 100%;
  height: 100%;
}

.bio-joint__name {
  color: var(--p-text-color);
}

/* Beside a conduit running down, clear of its vessel */
.bio-joint__name.bio-joint__name--beside {
  top: 50%;
  left: calc(50% + 40px);
  transform: translateY(-50%);
}

/* Above a joint running up out of a microdomain, on its cell's side, clear of the microdomain's name */
.bio-joint__name.bio-joint__name--above {
  top: auto;
  bottom: calc(100% + 6px);
}

.bio-joint--broken .bio-joint__name {
  color: var(--p-orange-500);
}

.bio-joint--selected .bio-joint__name {
  color: var(--p-primary-color);
}
</style>
