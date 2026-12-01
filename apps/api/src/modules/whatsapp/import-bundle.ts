import { waExportChatOf } from '@wings/shared';
import { strFromU8, unzipSync } from 'fflate';

/**
 * The conversations in what the Admin hands over for "Importar em lote": a `.txt` export, a phone's
 * `.zip` export (the chat and its media), or one `.zip` holding many of those. Each conversation
 * keeps its own file, the one that goes to the deal with its media inside. Used by the CLI; the
 * screen does the same in the browser.
 */

export interface BundleConversation {
  /** The export's own name ("Conversa do WhatsApp com Maria.zip"): it names the contact. */
  fileName: string;
  bytes: Uint8Array;
  text: string;
}

/**
 * A small `.zip` can expand many times its size. Counting the bytes that leave every `unzipSync`
 * caps the memory one package may take; the screen has the same 1 GB ceiling.
 */
export const WA_BUNDLE_MAX_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024;
/** `tudo.zip > lote.zip > conversa.zip` is already more than the Admin hands over by hand. */
const MAX_ZIP_DEPTH = 3;

const isTxt = (name: string) => /\.txt$/i.test(name);
const isZip = (name: string) => /\.zip$/i.test(name);
const baseName = (path: string) => path.split('/').pop() ?? path;
const ignored = (path: string) => /(^|\/)__MACOSX\//.test(path) || baseName(path).startsWith('.');

const tooLarge = () =>
  new Error('pacote grande demais ao abrir: acima do limite descompactado');

/** One file as the Admin gave it: zero, one or many conversations. */
export function conversationsOf(
  fileName: string,
  bytes: Uint8Array,
  options: { uncompressedLimit?: number } = {},
): BundleConversation[] {
  return conversationsWithin(
    fileName,
    bytes,
    { remaining: options.uncompressedLimit ?? WA_BUNDLE_MAX_UNCOMPRESSED_BYTES },
    0,
  );
}

function conversationsWithin(
  fileName: string,
  bytes: Uint8Array,
  budget: { remaining: number },
  depth: number,
): BundleConversation[] {
  if (isTxt(fileName)) {
    if (bytes.byteLength > budget.remaining) throw tooLarge();
    budget.remaining -= bytes.byteLength;
    return [{ fileName, bytes, text: strFromU8(bytes) }];
  }
  if (!isZip(fileName)) return [];
  // The count is spent before inflating, so a bomb never gets the chance to grow in memory.
  if (depth >= MAX_ZIP_DEPTH) throw tooLarge();
  const entries = unzipSync(bytes, {
    filter: (file) => {
      if (file.originalSize > budget.remaining) throw tooLarge();
      budget.remaining -= file.originalSize;
      return true;
    },
  });
  // A phone's export: one chat, maybe with media beside it.
  const chat = waExportChatOf(Object.keys(entries));
  if (chat) return [{ fileName, bytes, text: strFromU8(entries[chat]!) }];
  // A bundle: every export inside it is a conversation of its own.
  return Object.entries(entries)
    .filter(([name]) => !ignored(name) && (isTxt(name) || isZip(name)))
    .flatMap(([name, inner]) =>
      isZip(name)
        ? conversationsWithin(baseName(name), inner, budget, depth + 1)
        : [{ fileName: baseName(name), bytes: inner, text: strFromU8(inner) }],
    );
}
