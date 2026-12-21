/** Keeps each user's cloned and designed voices private on the shared vendor accounts. */
import type { AuthService } from './auth';
import type { StudioStore } from './studioStore';
import type { TtsVoiceAccess } from './tts';

/**
 * - Vendor stock voices: everyone.
 * - A clone or designed voice: the user who made it, and admins.
 * - A custom voice with no recorded owner (made on the vendor's site or before owners were
 *   recorded): listed for admins only, who run the vendor account.
 */
export function createVoiceAccess(deps: { store: StudioStore; auth: AuthService }): TtsVoiceAccess {
  const { store, auth } = deps;
  return {
    canList(req, provider, voice) {
      const user = auth.userFromRequest(req);
      if (user?.role === 'admin') return true;
      const owner = store.getTtsVoiceOwner(provider, voice.id);
      if (owner !== null) return owner === user?.id;
      return !voice.isCustom;
    },
    canUse(req, provider, voiceId) {
      const owner = store.getTtsVoiceOwner(provider, voiceId);
      if (owner === null) return true;
      const user = auth.userFromRequest(req);
      return user?.role === 'admin' || owner === user?.id;
    },
    onCreated(req, provider, voiceId) {
      store.recordTtsVoice(auth.userFromRequest(req)?.id ?? 0, provider, voiceId);
    },
  };
}
