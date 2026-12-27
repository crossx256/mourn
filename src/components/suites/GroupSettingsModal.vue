<template>
  <q-dialog v-model="dialogOpen">
    <DialogCard title="suite settings" size="lg" flush @close="closeDialog">
      <div v-if="settingsGroup" class="suite-settings-profile">
        <q-avatar size="56px" class="suite-settings-avatar">
          <img v-if="settingsGroup.avatarUrl" :src="settingsGroup.avatarUrl" alt="" />
          <q-icon v-else name="mdi-shape" size="24px" />
        </q-avatar>
        <div class="m-row__main">
          <span class="suite-settings-name">{{ settingsGroup.name }}</span>
          <span class="m-row__sub">
            {{ uniqueMembers.length }} members ·
            {{ settingsGroup.isPublic ? 'public' : 'private' }}
          </span>
        </div>
        <span
          class="suite-role-badge"
          :class="`suite-role-badge--${(currentMember?.role ?? 'user').toLowerCase()}`"
          >{{ currentMember?.role ?? 'member' }}</span
        >
      </div>

      <q-tabs v-model="activeTab" dense no-caps align="left" class="suite-settings-tabs">
        <q-tab name="overview" label="overview" />
        <q-tab name="members" label="members" />
        <q-tab
          v-if="canManageJoinRequests"
          name="requests"
          :label="`requests${joinRequests.length ? ` (${joinRequests.length})` : ''}`"
        />
      </q-tabs>

      <q-card-section class="suite-settings-content">
        <div v-if="!settingsGroup" class="suite-settings-empty">
          <q-spinner color="primary" size="24px" />
        </div>

        <div v-else-if="activeTab === 'overview'" class="suite-settings-section">
          <template v-if="canEditMeta">
            <div class="suite-avatar-editor">
              <q-avatar size="64px" class="suite-settings-avatar">
                <img v-if="editAvatarUrl" :src="editAvatarUrl" alt="Suite avatar preview" />
                <q-icon v-else name="mdi-shape" size="28px" color="grey-6" />
              </q-avatar>
              <div class="suite-avatar-actions">
                <input
                  ref="avatarInputRef"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  class="hidden"
                  @change="uploadAvatar"
                />
                <button
                  type="button"
                  class="m-btn m-btn--sm"
                  :disabled="avatarUploading"
                  @click="avatarInputRef?.click()"
                >
                  {{ avatarUploading ? 'uploading…' : 'upload' }}
                </button>
                <button
                  v-if="editAvatarUrl"
                  type="button"
                  class="m-btn m-btn--sm m-btn--danger"
                  :disabled="avatarUploading"
                  @click="editAvatarUrl = ''"
                >
                  remove
                </button>
              </div>
            </div>

            <div class="m-field mb-4">
              <label class="m-label">name</label>
              <q-input
                v-model="editName"
                dense
                outlined
                square
                hide-bottom-space
                :error="!editName.trim()"
                error-message="name is required"
              />
            </div>

            <div class="m-field mb-4">
              <label class="m-label">avatar url</label>
              <q-input
                v-model="editAvatarUrl"
                dense
                outlined
                square
                hide-bottom-space
                placeholder="ibb.co or catbox.moe url"
              />
            </div>

            <div class="m-field mb-4">
              <label class="m-label">description</label>
              <q-input
                v-model="editDescription"
                dense
                outlined
                square
                autogrow
                type="textarea"
                maxlength="280"
                hide-bottom-space
              />
            </div>

            <label class="toggle-item">
              <input type="checkbox" :checked="editIsPublic" @change="onPublicInput" />
              <span class="toggle-switch" aria-hidden="true" />
              <span class="toggle-info">
                <span class="toggle-label">public</span>
                <span class="toggle-desc">listed in discovery, people can ask to join</span>
              </span>
            </label>

            <div class="suite-settings-actions">
              <button
                type="button"
                class="m-btn m-btn--primary"
                :disabled="!editName.trim() || savingMeta"
                @click="saveMeta"
              >
                {{ savingMeta ? 'saving…' : 'save' }}
              </button>
            </div>
          </template>

          <p v-else-if="settingsGroup.description" class="m-prose">
            {{ settingsGroup.description }}
          </p>
          <p v-else class="m-empty">no description</p>

          <div v-if="isAdmin" class="m-field mt-4 mb-4">
            <label class="m-label">disappearing messages</label>
            <q-select
              :model-value="expirySeconds"
              :options="EXPIRY_OPTIONS"
              :loading="savingExpiry"
              :disable="savingExpiry"
              emit-value
              map-options
              dense
              outlined
              square
              hide-bottom-space
              @update:model-value="setExpiry"
            />
          </div>

          <!-- Report the suite (§4b). Available to EVERY member, manager or
               not — reporting is not an admin capability. -->
          <div class="suite-report-row">
            <button type="button" class="m-btn m-btn--sm" @click="onReportSuite">
              report this suite
            </button>
          </div>
        </div>

        <div
          v-else-if="activeTab === 'members'"
          class="suite-settings-section suite-members-section"
        >
          <div>
            <div v-for="member in uniqueMembers" :key="member.userId" class="suite-member-row">
              <q-avatar size="40px" class="suite-member-avatar">
                <img
                  v-if="member.profile?.profilePicture"
                  :src="member.profile.profilePicture"
                  :alt="member.username"
                />
                <q-icon v-else name="mdi-account" size="18px" color="grey-6" />
              </q-avatar>

              <div class="m-row__main">
                <span class="m-row__title">
                  {{ member.profile?.displayName || member.username || 'member' }}
                </span>
                <span class="m-row__sub">@{{ member.username || 'user' }}</span>
              </div>

              <span
                class="suite-role-badge"
                :class="`suite-role-badge--${member.role.toLowerCase()}`"
              >
                {{ member.role }}
              </span>

              <q-btn
                v-if="member.userId !== authStore.user?.id && member.identityPub"
                flat
                round
                dense
                icon="mdi-shield-check-outline"
                class="suite-icon-button"
                @click="verifyMember(member)"
              >
                <q-tooltip>verify safety number</q-tooltip>
              </q-btn>

              <q-btn-dropdown
                v-if="canManageMember(member)"
                flat
                dense
                no-caps
                dropdown-icon="mdi-dots-vertical"
                class="suite-icon-button"
              >
                <q-list class="suite-action-menu">
                  <q-item
                    v-if="isOwner && member.role !== 'OWNER'"
                    clickable
                    v-close-popup
                    @click="confirmMemberAction('transfer', member)"
                  >
                    <q-item-section avatar><q-icon name="mdi-crown" size="16px" /></q-item-section>
                    <q-item-section>transfer ownership</q-item-section>
                  </q-item>
                  <q-item
                    v-if="isOwner && member.role === 'USER'"
                    clickable
                    v-close-popup
                    @click="updateMemberRole(member.userId, 'ADMIN')"
                  >
                    <q-item-section avatar
                      ><q-icon name="mdi-shield-account" size="16px"
                    /></q-item-section>
                    <q-item-section>make admin</q-item-section>
                  </q-item>
                  <q-item
                    v-if="isOwner && member.role === 'ADMIN'"
                    clickable
                    v-close-popup
                    @click="updateMemberRole(member.userId, 'USER')"
                  >
                    <q-item-section avatar
                      ><q-icon name="mdi-account" size="16px"
                    /></q-item-section>
                    <q-item-section>remove admin</q-item-section>
                  </q-item>

                  <q-separator />
                  <q-item-label header>permissions</q-item-label>
                  <q-item
                    v-for="permission in memberPermissionOptions"
                    :key="permission.key"
                    clickable
                    @click="toggleMemberPermission(member, permission.key)"
                  >
                    <q-item-section avatar>
                      <q-icon
                        :name="
                          member[permission.key]
                            ? 'mdi-checkbox-marked'
                            : 'mdi-checkbox-blank-outline'
                        "
                        size="16px"
                      />
                    </q-item-section>
                    <q-item-section>{{ permission.label }}</q-item-section>
                  </q-item>

                  <q-separator />
                  <q-item
                    clickable
                    v-close-popup
                    class="text-negative"
                    @click="confirmMemberAction('remove', member)"
                  >
                    <q-item-section avatar
                      ><q-icon name="mdi-account-remove" size="16px"
                    /></q-item-section>
                    <q-item-section>remove from suite</q-item-section>
                  </q-item>
                </q-list>
              </q-btn-dropdown>
            </div>
          </div>

          <template v-if="canManageJoinRequests && invites.length">
            <span class="m-label suite-invited-label">invited</span>
            <div v-for="invite in invites" :key="invite.id" class="suite-member-row">
              <div class="m-row__main">
                <span class="m-row__title">@{{ invite.username || 'user' }}</span>
              </div>
              <button type="button" class="m-btn m-btn--sm" @click="cancelInvite(invite.id)">
                cancel
              </button>
            </div>
          </template>
        </div>

        <div
          v-else-if="activeTab === 'requests'"
          class="suite-settings-section suite-members-section"
        >
          <div v-if="joinRequestsLoading" class="suite-settings-empty">
            <q-spinner color="primary" size="24px" />
          </div>
          <div v-else-if="joinRequests.length === 0" class="suite-settings-empty">
            no pending requests
            <button type="button" class="m-btn m-btn--sm" @click="loadJoinRequests">refresh</button>
          </div>
          <div v-else>
            <div v-for="request in joinRequests" :key="request.requestId" class="suite-member-row">
              <q-avatar size="40px" class="suite-member-avatar">
                <img
                  v-if="request.profile?.profilePicture"
                  :src="request.profile.profilePicture"
                  :alt="request.username"
                />
                <q-icon v-else name="mdi-account" size="18px" color="grey-6" />
              </q-avatar>
              <div class="m-row__main">
                <span class="m-row__title">
                  {{ request.profile?.displayName || request.username }}
                </span>
                <span class="m-row__sub">@{{ request.username }}</span>
                <span class="m-row__sub">asked {{ formatRequestDate(request.createdAt) }}</span>
              </div>
              <div class="suite-request-actions">
                <button
                  type="button"
                  class="m-btn m-btn--sm"
                  :disabled="respondingRequestId === request.requestId"
                  @click="respondJoinRequest(request.requestId, 'REJECTED')"
                >
                  reject
                </button>
                <button
                  type="button"
                  class="m-btn m-btn--sm m-btn--primary"
                  :disabled="respondingRequestId === request.requestId"
                  @click="respondJoinRequest(request.requestId, 'ACCEPTED')"
                >
                  accept
                </button>
              </div>
            </div>
          </div>
        </div>
      </q-card-section>
    </DialogCard>
  </q-dialog>

  <q-dialog v-model="confirmPublicOpen">
    <DialogCard title="make this suite public?" @close="cancelPublicToggle">
      <p>
        its name, avatar and description appear in discovery. members and messages stay private.
      </p>
      <template #actions>
        <button type="button" class="m-btn" @click="cancelPublicToggle">cancel</button>
        <button type="button" class="m-btn m-btn--primary" @click="confirmPublicToggle">
          make public
        </button>
      </template>
    </DialogCard>
  </q-dialog>

  <q-dialog v-model="memberConfirmOpen">
    <DialogCard :title="memberConfirmTitle" @close="memberConfirmOpen = false">
      <p>{{ memberConfirmMessage }}</p>
      <template #actions>
        <button type="button" class="m-btn" @click="memberConfirmOpen = false">cancel</button>
        <button
          type="button"
          class="m-btn m-btn--primary"
          :disabled="memberActionLoading"
          @click="performMemberAction"
        >
          {{ memberConfirmAction === 'remove' ? 'remove' : 'transfer' }}
        </button>
      </template>
    </DialogCard>
  </q-dialog>

  <q-dialog v-model="verifyOpen">
    <DialogCard
      :title="`verify ${verifyTarget?.profile?.displayName || verifyTarget?.username || 'member'}`"
      @close="verifyOpen = false"
    >
      <p>compare this safety number in person or over a call.</p>
      <div v-if="verifyLoading" class="m-empty"><q-spinner color="primary" size="20px" /></div>
      <p v-else class="m-code">{{ verifyNumber }}</p>
      <p v-if="verifyError" class="m-error" role="alert">{{ verifyError }}</p>
    </DialogCard>
  </q-dialog>
</template>

<script setup lang="ts">
import DialogCard from 'src/components/DialogCard.vue';
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useGroupStore, type GroupMember, type GroupRole } from 'src/stores/groupStore';
import { useAuthStore } from 'src/stores/auth';
import { useNotificationsStore } from 'src/stores/notifications';
import { openTicketReport } from 'src/utils/ticketLinks';
import { useQuasar } from 'quasar';

const props = defineProps<{
  modelValue: boolean;
  groupId: string | null;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
}>();

const groupStore = useGroupStore();
const authStore = useAuthStore();
const notificationsStore = useNotificationsStore();
const router = useRouter();
const $q = useQuasar();

/**
 * Report the suite (§4b). Suite-level only for this cut — a report about
 * individual messages inside a suite goes through the vault message report.
 * The server re-checks membership before writing the ticket.
 */
function onReportSuite() {
  const group = settingsGroup.value;
  if (!group) return;
  const label = `Suite "${group.name}"`;
  emit('update:modelValue', false);
  void openTicketReport(router, {
    targetType: 'suite',
    targetRef: group.id,
    label,
  });
}
const dialogOpen = computed({
  get: () => props.modelValue,
  set: (value) => emit('update:modelValue', value),
});
const settingsGroup = computed(() =>
  props.groupId ? (groupStore.groups.get(props.groupId) ?? null) : null,
);
const uniqueMembers = computed(() => {
  const byUser = new Map<string, GroupMember>();
  for (const member of settingsGroup.value?.members ?? []) {
    const existing = byUser.get(member.userId);
    if (!existing) {
      byUser.set(member.userId, { ...member, devices: [...(member.devices ?? [])] });
      continue;
    }
    const devices = [...(existing.devices ?? [])];
    for (const device of member.devices ?? []) {
      if (!devices.some((item) => item.deviceId === device.deviceId)) devices.push(device);
    }
    if (member.deviceId && !devices.some((item) => item.deviceId === member.deviceId)) {
      devices.push({ deviceId: member.deviceId, identityPub: member.identityPub ?? null });
    }
    existing.devices = devices;
  }
  return Array.from(byUser.values());
});
const currentMember = computed(() =>
  uniqueMembers.value.find((member) => member.userId === authStore.user?.id),
);
const isOwner = computed(() => currentMember.value?.role === 'OWNER');
const isAdmin = computed(() => currentMember.value?.role === 'ADMIN' || isOwner.value);
const canEditMeta = isOwner;
const canManageJoinRequests = computed(
  () => isAdmin.value || Boolean(currentMember.value?.canAddMembers),
);

const activeTab = ref<'overview' | 'members' | 'requests'>('overview');
const editName = ref('');
const editAvatarUrl = ref('');
const editDescription = ref('');
const editIsPublic = ref(false);
const savingMeta = ref(false);
const avatarUploading = ref(false);
const avatarInputRef = ref<HTMLInputElement | null>(null);
const confirmPublicOpen = ref(false);

interface JoinRequestView {
  requestId: string;
  userId: string;
  username: string;
  profile: { displayName: string | null; profilePicture: string | null } | null;
  createdAt: string;
}
const joinRequests = ref<JoinRequestView[]>([]);
const joinRequestsLoading = ref(false);
const respondingRequestId = ref<string | null>(null);

const memberPermissionOptions: Array<{
  key: 'canPinMessages' | 'canAddMembers' | 'canSendMedia' | 'canChangeOptions';
  label: string;
}> = [
  { key: 'canAddMembers', label: 'Invite and manage requests' },
  { key: 'canSendMedia', label: 'Post messages and media' },
];

const EXPIRY_OPTIONS = [
  { label: 'off', value: 0 },
  { label: 'after 1 hour', value: 3600 },
  { label: 'after 1 day', value: 86400 },
  { label: 'after 1 week', value: 604800 },
  { label: 'after 4 weeks', value: 2419200 },
];
const savingExpiry = ref(false);
const expirySeconds = computed(() =>
  settingsGroup.value?.disappearingMessagesEnabled
    ? (settingsGroup.value.disappearingMessagesDuration ?? 0)
    : 0,
);
async function setExpiry(seconds: number) {
  if (!props.groupId) return;
  savingExpiry.value = true;
  try {
    const ok = await groupStore.updateDisappearingMessages(props.groupId, seconds > 0, seconds);
    if (!ok) $q.notify({ type: 'negative', message: groupStore.lastError || 'could not save' });
  } finally {
    savingExpiry.value = false;
  }
}

const invites = ref<Array<{ id: string; username: string }>>([]);
async function loadInvites() {
  invites.value =
    props.groupId && canManageJoinRequests.value
      ? await groupStore.fetchGroupInvites(props.groupId)
      : [];
}
async function cancelInvite(inviteId: string) {
  if (!props.groupId) return;
  if (await groupStore.cancelGroupInvite(props.groupId, inviteId)) await loadInvites();
  else $q.notify({ type: 'negative', message: groupStore.lastError || 'could not cancel' });
}

function syncForm() {
  const group = settingsGroup.value;
  if (!group) return;
  editName.value = group.name;
  editAvatarUrl.value = group.avatarUrl ?? '';
  editDescription.value = group.description ?? '';
  editIsPublic.value = Boolean(group.isPublic);
}

watch(
  () => [props.modelValue, props.groupId] as const,
  async ([isOpen, groupId]) => {
    if (!isOpen || !groupId) return;
    await groupStore.fetchGroupDetails(groupId);
    syncForm();
    activeTab.value = 'overview';
    if (canManageJoinRequests.value) await loadJoinRequests();
  },
);

watch(activeTab, (tab) => {
  if (tab === 'requests') void loadJoinRequests();
  if (tab === 'members') void loadInvites();
});

function closeDialog() {
  dialogOpen.value = false;
}

function canManageMember(member: GroupMember): boolean {
  if (!isAdmin.value || member.userId === authStore.user?.id || member.role === 'OWNER')
    return false;
  if (member.role === 'ADMIN' && !isOwner.value) return false;
  return true;
}

async function loadJoinRequests() {
  if (!props.groupId || !canManageJoinRequests.value) {
    joinRequests.value = [];
    return;
  }
  joinRequestsLoading.value = true;
  try {
    joinRequests.value = await groupStore.fetchGroupJoinRequests(props.groupId);
  } finally {
    joinRequestsLoading.value = false;
  }
}

async function respondJoinRequest(requestId: string, action: 'ACCEPTED' | 'REJECTED') {
  if (!props.groupId || respondingRequestId.value) return;
  respondingRequestId.value = requestId;
  try {
    const ok = await groupStore.respondToJoinRequest(props.groupId, requestId, action);
    if (ok) {
      joinRequests.value = joinRequests.value.filter((request) => request.requestId !== requestId);
      const notification = notificationsStore.notifications.find(
        (item) => String(item.data?.requestId ?? '') === requestId,
      );
      if (notification) await notificationsStore.markAsRead(notification.id);
      await groupStore.fetchGroupDetails(props.groupId);
      $q.notify({
        type: action === 'ACCEPTED' ? 'positive' : 'info',
        message: action === 'ACCEPTED' ? 'Join request accepted.' : 'Join request rejected.',
      });
    } else {
      $q.notify({ type: 'negative', message: groupStore.lastError || 'could not update request' });
    }
  } finally {
    respondingRequestId.value = null;
  }
}

function onPublicInput(event: Event) {
  const next = (event.target as HTMLInputElement).checked;
  if (next && !editIsPublic.value) {
    confirmPublicOpen.value = true;
    return;
  }
  editIsPublic.value = next;
}
function cancelPublicToggle() {
  confirmPublicOpen.value = false;
  editIsPublic.value = false;
}
function confirmPublicToggle() {
  editIsPublic.value = true;
  confirmPublicOpen.value = false;
}

async function saveMeta() {
  if (!props.groupId || !editName.value.trim()) return;
  savingMeta.value = true;
  try {
    await groupStore.updateGroupMeta(props.groupId, {
      name: editName.value.trim(),
      avatarUrl: editAvatarUrl.value.trim(),
      description: editDescription.value.trim(),
      isPublic: editIsPublic.value,
    });
  } finally {
    savingMeta.value = false;
  }
}

async function uploadAvatar(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || !props.groupId) return;
  avatarUploading.value = true;
  try {
    const url = await groupStore.uploadGroupAvatar(props.groupId, file);
    if (url) {
      editAvatarUrl.value = url;
      $q.notify({ type: 'positive', message: 'suite image updated' });
    } else {
      $q.notify({
        type: 'negative',
        message: groupStore.lastError || 'suite image upload failed',
      });
    }
  } finally {
    avatarUploading.value = false;
  }
}

async function updateMemberRole(targetUserId: string, role: GroupRole) {
  if (!props.groupId) return;
  const ok = await groupStore.updateMemberRole(props.groupId, targetUserId, role);
  $q.notify({
    type: ok ? 'positive' : 'negative',
    message: ok
      ? `Member role changed to ${role.toLowerCase()}.`
      : groupStore.lastError || 'Role update failed.',
  });
}

async function toggleMemberPermission(
  member: GroupMember,
  key: 'canPinMessages' | 'canAddMembers' | 'canSendMedia' | 'canChangeOptions',
) {
  if (!props.groupId) return;
  const ok = await groupStore.updateMemberPermissions(props.groupId, member.userId, {
    [key]: !member[key],
  });
  if (!ok)
    $q.notify({ type: 'negative', message: groupStore.lastError || 'permission update failed' });
}

const memberConfirmOpen = ref(false);
const memberConfirmAction = ref<'remove' | 'transfer'>('remove');
const memberConfirmTarget = ref<GroupMember | null>(null);
const memberActionLoading = ref(false);
const memberConfirmTitle = computed(() =>
  memberConfirmAction.value === 'remove' ? 'Remove member?' : 'Transfer ownership?',
);
const memberConfirmMessage = computed(() => {
  const name =
    memberConfirmTarget.value?.profile?.displayName ||
    memberConfirmTarget.value?.username ||
    'this member';
  return memberConfirmAction.value === 'remove'
    ? `${name} will immediately lose access to this Suite and future MLS messages.`
    : `${name} will become the Suite owner. You will be demoted to admin.`;
});

function confirmMemberAction(action: 'remove' | 'transfer', member: GroupMember) {
  memberConfirmAction.value = action;
  memberConfirmTarget.value = member;
  memberConfirmOpen.value = true;
}

async function performMemberAction() {
  if (!props.groupId || !memberConfirmTarget.value) return;
  memberActionLoading.value = true;
  try {
    const targetId = memberConfirmTarget.value.userId;
    const ok =
      memberConfirmAction.value === 'remove'
        ? await groupStore.removeMember(props.groupId, targetId)
        : await groupStore.transferOwnership(props.groupId, targetId);
    if (ok) {
      memberConfirmOpen.value = false;
      $q.notify({
        type: 'positive',
        message:
          memberConfirmAction.value === 'remove'
            ? 'Member removed from the Suite.'
            : 'Suite ownership transferred.',
      });
    } else {
      $q.notify({ type: 'negative', message: groupStore.lastError || 'member update failed' });
    }
  } finally {
    memberActionLoading.value = false;
  }
}

const verifyOpen = ref(false);
const verifyTarget = ref<GroupMember | null>(null);
const verifyNumber = ref('');
const verifyLoading = ref(false);
const verifyError = ref('');
async function verifyMember(member: GroupMember) {
  verifyTarget.value = member;
  verifyNumber.value = '';
  verifyError.value = '';
  verifyLoading.value = true;
  verifyOpen.value = true;
  try {
    const number = await groupStore.computeMemberSafetyNumber(member.userId, props.groupId);
    if (number) verifyNumber.value = number;
    else verifyError.value = 'Could not compute a safety number for this member.';
  } finally {
    verifyLoading.value = false;
  }
}

function formatRequestDate(value: string): string {
  return new Date(value)
    .toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    .toUpperCase();
}
</script>

<style scoped>
.suite-settings-content {
  /* A set height, so tabs scroll inside it and switching does not resize; it
     gives way when the window is short. */
  flex: 0 1 420px !important;
  height: 420px;
  min-height: 0;
  padding: 0;
  overflow: hidden;
}
.suite-settings-profile {
  display: flex;
  align-items: center;
  gap: var(--sp-4);
  padding: var(--sp-5);
  border-bottom: 1px solid var(--dash-border);
}
.suite-settings-avatar,
.suite-member-avatar {
  flex: none;
  border: 1px solid var(--dash-border-hover);
  background: var(--dash-card);
  color: var(--dash-muted);
}
.suite-settings-name {
  overflow: hidden;
  color: var(--dash-text);
  font-size: var(--fs-xl);
  font-weight: 600;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.suite-settings-tabs {
  padding: 0 var(--sp-3);
  border-bottom: 1px solid var(--dash-border);
}
.suite-settings-section {
  height: 100%;
  padding: var(--sp-5);
  overflow-y: auto;
}
.suite-members-section {
  padding: 0;
}
.suite-settings-empty {
  display: flex;
  min-height: 220px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--sp-3);
  color: var(--dash-muted);
  font-size: var(--fs-md);
}
.suite-avatar-editor {
  display: flex;
  align-items: center;
  gap: var(--sp-4);
  margin-bottom: var(--sp-5);
}
.suite-avatar-actions,
.suite-settings-actions,
.suite-request-actions {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}
.suite-settings-actions {
  justify-content: flex-end;
  margin-top: var(--sp-4);
}
/* Every member can report a suite, manager or not. */
.suite-report-row {
  margin-top: var(--sp-5);
  padding-top: var(--sp-4);
  border-top: 1px solid var(--dash-border);
}
.suite-invited-label {
  display: block;
  padding: var(--sp-3) var(--sp-5) 0;
}
.suite-member-row {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  min-height: 64px;
  padding: var(--sp-2) var(--sp-5);
}
.suite-member-row + .suite-member-row {
  border-top: 1px solid var(--dash-border);
}
.suite-role-badge {
  flex: none;
  padding: 2px var(--sp-2);
  border: 1px solid var(--dash-border-hover);
  color: var(--dash-muted);
  font-size: var(--fs-xs);
  line-height: 1.4;
  text-transform: lowercase;
}
.suite-role-badge--owner {
  border-color: rgb(var(--m-accent-rgb, 255 0 0) / 0.4);
  color: var(--primary);
}
.suite-role-badge--admin {
  color: var(--dash-warning);
}
.suite-icon-button {
  width: 32px;
  height: 32px;
  min-width: 32px;
  color: var(--dash-muted);
}
.suite-action-menu {
  min-width: 240px;
}
.hidden {
  display: none;
}
@media (max-width: 640px) {
  .suite-member-row {
    flex-wrap: wrap;
  }
  .suite-request-actions {
    width: 100%;
    justify-content: flex-end;
  }
}
</style>
