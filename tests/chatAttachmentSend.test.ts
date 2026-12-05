import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { ref } from 'vue';
import { expect, it, vi } from 'vitest';

const page = readFileSync(new URL('../src/pages/MessagingPage.vue', import.meta.url), 'utf8');
const source = page.slice(page.indexOf('async function sendVaultFiles('), page.indexOf('const activeTransfers'));
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } });

it('sends an encrypted DM attachment without a session probe that closes the thread', async () => {
  const snapshot = { linkId: 'link', recipientId: 'recipient' };
  const devices = [{ id: 'device' }];
  const attachment = { blobId: 'blob' };
  let open = true;
  const refreshLinks = vi.fn(async (options?: { skipSessionCheck?: boolean }) => {
    if (!options?.skipSessionCheck) open = false;
  });
  const vaultStore = { initialize: vi.fn(), sendMessage: vi.fn() };
  const encryptAndUploadBlob = vi.fn(async () => attachment);
  const bindings = {
    conversationSnapshot: () => snapshot, canExchangeMessages: ref(true), canAttachFiles: ref(true),
    isUploadingAttachment: ref(false), MAX_ATTACHMENT_BYTES: 1024, replyingTo: ref(null),
    dashboardStore: { randomizeFileNames: false }, vaultStore, refreshLinks, $q: { notify: vi.fn() },
    currentConversation: () => open, currentAccount: () => true, isChatUnavailable: ref(false),
    authStore: { csrfToken: 'csrf', fetchCsrfToken: vi.fn() }, recipientDevices: () => devices,
    resolveUploadFileName: (name: string) => name, attachmentFileName: (file: File) => file.name,
    encryptAndUploadBlob, resolveApiUrl: () => '', createClientMessageId: () => 'message',
    buildMessageEnvelope: (text: string) => text, buildBlobMessageText: () => 'encrypted attachment metadata',
    vaultAttachmentContext: () => null, pinToBottom: vi.fn(), handleSendError: vi.fn(),
  };
  const send = new Function(...Object.keys(bindings), `${outputText}\nreturn sendVaultFiles;`)(
    ...Object.values(bindings),
  ) as (files: File[]) => Promise<void>;
  const file = new File(['sample'], 'sample.txt', { type: 'text/plain' });
  await send([file]);
  expect(open).toBe(true);
  expect(encryptAndUploadBlob).toHaveBeenCalledWith(file, { kind: 'link', id: 'link' }, 'csrf', '', { displayFilename: 'sample.txt' });
  expect(vaultStore.sendMessage).toHaveBeenCalledWith('link', 'recipient', devices, 'encrypted attachment metadata', { persistLocal: true, localMessageId: 'message' });
  expect(bindings.handleSendError).not.toHaveBeenCalled();
});
