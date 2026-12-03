import { and, eq, inArray } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { adCreativeUploads, adVideoUploads, WINGS_TENANT_ID } from '../../db/schema/index.js';

/**
 * Which uploaded images and videos a campaign request may use.
 *
 * An id is not enough: the id of someone else's file is not "ours" just
 * because it exists. The people of one tenant always see each other's
 * uploads, so the owner is the tenant, not the uploader — narrowing to the
 * uploader alone made "Escolher do Drive" hand back a creative that came from
 * a colleague's file and then refused the request.
 *
 * With no ids, no query is made and the answer is empty. Callers compare
 * counts without deduplicating: the screens never send the same id twice.
 */
export async function missingMedia(
  db: Database,
  input: { creativeIds: string[]; videoIds: string[] },
): Promise<{ images: boolean; videos: boolean }> {
  const creativeIds = [...new Set(input.creativeIds)];
  const videoIds = [...new Set(input.videoIds)];
  const [images, videos] = await Promise.all([
    creativeIds.length === 0
      ? []
      : await db
          .select({ id: adCreativeUploads.id })
          .from(adCreativeUploads)
          .where(
            and(
              inArray(adCreativeUploads.id, creativeIds),
              eq(adCreativeUploads.tenantId, WINGS_TENANT_ID),
            ),
          ),
    videoIds.length === 0
      ? []
      : await db
          .select({ id: adVideoUploads.id })
          .from(adVideoUploads)
          .where(
            and(inArray(adVideoUploads.id, videoIds), eq(adVideoUploads.tenantId, WINGS_TENANT_ID)),
          ),
  ]);
  return {
    images: images.length !== creativeIds.length,
    videos: videos.length !== videoIds.length,
  };
}
