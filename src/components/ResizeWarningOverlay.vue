<template>
  <Transition name="resize-warning">
    <div v-if="show" class="resize-warning-overlay">
      <div class="resize-warning-card">
        <div class="resize-warning-icon">
          <i class="pi pi-angle-double-left resize-warning-arrow resize-warning-arrow--left"></i>
          <i class="pi pi-desktop resize-warning-window"></i>
          <i class="pi pi-angle-double-right resize-warning-arrow resize-warning-arrow--right"></i>
        </div>
        <h3 class="resize-warning-title">More room needed</h3>
        <p class="resize-warning-copy">
          Widen your browser window to keep editing — the parameter and port panels need a bit more horizontal space to
          display properly.
        </p>
        <div class="resize-warning-meter" role="img" :aria-label="`Window is ${width} pixels wide, ${needed} needed`">
          <div class="resize-warning-meter-track">
            <div class="resize-warning-meter-fill" :style="{ width: widthProgressPercent + '%' }"></div>
          </div>
          <div class="resize-warning-meter-labels">
            <span>{{ width }}px</span>
            <span>{{ needed }}px needed</span>
          </div>
        </div>
      </div>
    </div>
  </Transition>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  /** Whether the window is too narrow, and the view behind steps aside. */
  show: { type: Boolean, default: false },
  /** How wide the window is, in CSS pixels. */
  width: { type: Number, required: true },
  /** How wide it needs to be. */
  needed: { type: Number, required: true },
})

const widthProgressPercent = computed(() => Math.min(100, Math.round((props.width / props.needed) * 100)))
</script>

<style scoped>
/* ── Resize warning overlay ── */
.resize-warning-overlay {
  position: absolute;
  inset: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(15, 15, 20, 0.45);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}

.resize-warning-card {
  width: min(420px, 100%);
  text-align: center;
  padding: 32px 28px;
  border: 1px solid var(--p-content-border-color);
  border-radius: 12px;
  background: var(--p-content-background);
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.18);
}

.resize-warning-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  margin-bottom: 20px;
}

.resize-warning-window {
  font-size: 2.5rem;
  color: var(--p-primary-color);
}

.resize-warning-arrow {
  font-size: 1.375rem;
  color: var(--p-primary-color);
  opacity: 0.45;
  animation-duration: 1.6s;
  animation-iteration-count: infinite;
  animation-timing-function: ease-in-out;
}

.resize-warning-arrow--left {
  animation-name: resize-warning-pulse-left;
}

.resize-warning-arrow--right {
  animation-name: resize-warning-pulse-right;
  animation-delay: 0.1s;
}

@keyframes resize-warning-pulse-left {
  0%,
  100% {
    transform: translateX(0);
    opacity: 0.4;
  }
  50% {
    transform: translateX(-6px);
    opacity: 1;
  }
}

@keyframes resize-warning-pulse-right {
  0%,
  100% {
    transform: translateX(0);
    opacity: 0.4;
  }
  50% {
    transform: translateX(6px);
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .resize-warning-arrow {
    animation: none;
    opacity: 0.7;
  }
}

.resize-warning-title {
  font-size: 1.125rem;
  font-weight: 600;
  margin: 0 0 8px;
}

.resize-warning-copy {
  color: var(--p-text-muted-color);
  font-size: 0.875rem;
  line-height: 1.5;
  margin: 0 0 22px;
}

.resize-warning-meter-track {
  height: 6px;
  border-radius: 999px;
  background: var(--p-content-hover-background, rgba(0, 0, 0, 0.08));
  overflow: hidden;
}

.resize-warning-meter-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--p-primary-color);
  transition: width 0.15s ease-out;
}

.resize-warning-meter-labels {
  display: flex;
  justify-content: space-between;
  margin-top: 6px;
  font-size: 0.75rem;
  color: var(--p-text-muted-color);
  font-variant-numeric: tabular-nums;
}

/* Transition: overlay fades, card fades + scales in slightly */
.resize-warning-enter-active,
.resize-warning-leave-active {
  transition: opacity 0.18s ease;
}

.resize-warning-enter-from,
.resize-warning-leave-to {
  opacity: 0;
}

.resize-warning-enter-active .resize-warning-card,
.resize-warning-leave-active .resize-warning-card {
  transition:
    transform 0.18s ease,
    opacity 0.18s ease;
}

.resize-warning-enter-from .resize-warning-card,
.resize-warning-leave-to .resize-warning-card {
  transform: scale(0.96) translateY(6px);
  opacity: 0;
}
</style>
