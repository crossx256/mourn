<template>
  <q-dialog
    :model-value="!!letter"
    @update:model-value="
      (v: boolean) => {
        if (!v) emit('close');
      }
    "
  >
    <DialogCard
      v-if="letter"
      size="md"
      :title="
        letter.serialId ? `#${padSerial(letter.serialId)} ${letter.alias}` : `${letter.alias}`
      "
      @close="emit('close')"
    >
      <p class="letter-body">{{ letter.content }}</p>
      <p class="m-hint">{{ formattedDate }}</p>

      <section v-if="letter.mentions && letter.mentions.length > 0" class="m-list">
        <h3 class="m-hint">mentions</h3>
        <button
          v-for="mention in letter.mentions"
          :key="mention.id"
          type="button"
          class="m-row letter-mention"
          @click="onTeleport(mention.id)"
        >
          <span class="m-row__main">
            <span class="m-row__title">
              <template v-if="mention.serialId">#{{ padSerial(mention.serialId) }}</template>
              {{ mention.alias }}
            </span>
            <span v-if="getMentionContent(mention.id)" class="m-row__sub">
              {{ getMentionContent(mention.id) }}
            </span>
          </span>
          <q-icon name="mdi-chevron-right" size="16px" />
        </button>
      </section>

      <template #actions>
        <!-- Only an APPROVED letter is reportable (§4c): a report is a policy
             review, deliberately separate from the graveyard approval queue. -->
        <button v-if="letter.status === 'APPROVED'" type="button" class="m-btn" @click="onReport">
          report
        </button>
        <button type="button" class="m-btn" @click="emit('mention', letter)">mention</button>
      </template>
    </DialogCard>
  </q-dialog>
</template>

<script setup lang="ts">
import DialogCard from 'src/components/DialogCard.vue';
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import type { Letter } from 'src/types/graveyard';
import { useGraveyardStore } from 'src/stores/graveyard';
import { openTicketReport } from 'src/utils/ticketLinks';

const graveyardStore = useGraveyardStore();
const router = useRouter();

const props = defineProps<{
  letter: Letter | null;
}>();

const emit = defineEmits<{
  close: [];
  mention: [letter: Letter];
  teleport: [letterId: string];
}>();

/**
 * Hand the letter to the shared ticket composer. The server re-checks the
 * APPROVED status before writing the ticket, so a stale client can't report an
 * unapproved letter.
 */
function onReport() {
  const letter = props.letter;
  if (!letter || letter.status !== 'APPROVED') return;
  void openTicketReport(router, {
    targetType: 'letter',
    targetRef: letter.id,
    label: `Letter #${padSerial(letter.serialId ?? 0)}${letter.alias ? ` (${letter.alias})` : ''}`,
  });
}

function padSerial(id: number): string {
  return String(id).padStart(4, '0');
}

function onTeleport(letterId: string) {
  emit('close');
  emit('teleport', letterId);
}

function getMentionContent(mentionId: string): string {
  const found = graveyardStore.letters.find((l) => l.id === mentionId);
  if (!found) return '';
  return found.content.length > 100 ? found.content.slice(0, 100) + '…' : found.content;
}

const formattedDate = computed(() => {
  if (!props.letter) return '';
  const d = new Date(props.letter.createdAt);
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
});
</script>

<style scoped>
.letter-body {
  margin: 0;
  font-size: var(--fs-lg);
  line-height: 1.7;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.letter-mention {
  cursor: pointer;
}
.letter-mention:hover .m-row__title {
  color: var(--primary);
}
</style>
