<template>
  <div id="app">
    <NavBar v-if="!route.meta.public" />
    <main class="content" :class="{ 'content--public': route.meta.public }">
      <div v-if="!route.meta.public && candidateNotice" class="candidate-notice ui-note" :class="{ 'ui-note--error': candidateNotice.error }" role="status">
        <span>{{ candidateNotice.text }}</span>
        <router-link to="/training-candidates">查看候選庫</router-link>
        <button type="button" class="ui-btn ui-btn--ghost" @click="candidateNotice = null">關閉</button>
      </div>
      <router-view />
    </main>
  </div>
</template>

<script setup lang="ts">
import { candidateNotice } from './composables/useTrainingCandidates';
import NavBar from './components/NavBar.vue';
import { usePushNotifications } from './composables/usePushNotifications';
import './composables/useTheme';
import { useRoute } from 'vue-router';

const route = useRoute();
usePushNotifications();
</script>

<style>
.content {
  flex: 1;
  display: flex;
  flex-direction: column;
}
.candidate-notice { margin: 16px 24px 0; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
.content--public { display: block; }
</style>
