<template>
  <q-menu
    square
    :offset="[0, 8]"
    anchor="bottom right"
    self="top right"
    class="notif-menu"
    transition-show="jump-down"
    transition-hide="jump-up"
    @before-show="emit('open')"
  >
    <div class="notif-menu-shell">
      <div class="notif-menu-head">notifications</div>
      <div class="notif-divider" />
      <div class="notif-menu-scroll">
        <article v-for="item in store.notifications" :key="item.id" class="notif-item">
          <header>
            <strong>{{ item.title }}</strong>
            <time :datetime="item.createdAt">{{ formatTime(item.createdAt) }}</time>
          </header>
          <p>{{ item.message }}</p>
          <div v-if="item.type === 'LINK_REQUEST' && linkId(item)" class="notif-item__actions">
            <button
              v-close-popup
              type="button"
              class="m-btn m-btn--sm m-btn--primary"
              @click="emit('accept', linkId(item))"
            >
              accept
            </button>
            <button
              v-close-popup
              type="button"
              class="m-btn m-btn--sm"
              @click="emit('reject', linkId(item))"
            >
              reject
            </button>
          </div>
        </article>
        <p v-if="store.notifications.length === 0" class="notif-empty">nothing new</p>
      </div>
    </div>
  </q-menu>
</template>

<script setup lang="ts">
import { useNotificationsStore, type Notification } from 'src/stores/notifications';

const emit = defineEmits<{ open: []; accept: [linkId: string]; reject: [linkId: string] }>();
const store = useNotificationsStore();

function linkId(notification: Notification): string {
  const raw = notification.data?.linkId ?? notification.data?.link_id;
  return typeof raw === 'string' ? raw : '';
}

/** Local time: these are read next to message timestamps, which are local too. */
function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
</script>
