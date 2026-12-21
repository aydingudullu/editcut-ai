/**
 * Per-user cloud project timeline sync routes backed by SQLite StudioStore.
 * Only project JSON (timeline clips, cuts, captions, styles, media metadata) is
 * stored on the server; actual video/audio files remain local on the user's device.
 */
import express from 'express';
import type { AuthService } from './auth';
import {
  MAX_PROJECT_PAYLOAD_BYTES,
  MAX_PROJECTS_PER_USER,
  PROJECT_ID_PATTERN,
  type StudioStore,
} from './studioStore';

export function registerProjectRoutes(
  app: express.Express,
  deps: { store: StudioStore; auth: AuthService }
): void {
  const { store, auth } = deps;
  const projectJsonParser = express.json({ limit: '10mb' });

  app.get('/api/projects', (req, res) => {
    const user = auth.userFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Oturum açmanız gerekiyor.', code: 'AUTH_REQUIRED' });
      return;
    }
    const projects = store.listProjects(user.id);
    res.json({
      projects,
      maxProjects: MAX_PROJECTS_PER_USER,
      maxPayloadBytes: MAX_PROJECT_PAYLOAD_BYTES,
    });
  });

  app.get('/api/projects/:id', (req, res) => {
    const user = auth.userFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Oturum açmanız gerekiyor.', code: 'AUTH_REQUIRED' });
      return;
    }
    const projectId = String(req.params.id || '').trim();
    if (!PROJECT_ID_PATTERN.test(projectId)) {
      res.status(400).json({ error: 'Geçersiz proje kimliği.' });
      return;
    }
    const project = store.getProject(user.id, projectId);
    if (!project) {
      res.status(404).json({ error: 'Proje bulunamadı.' });
      return;
    }
    res.json({ project });
  });

  app.put('/api/projects/:id', projectJsonParser, (req, res) => {
    const user = auth.userFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Oturum açmanız gerekiyor.', code: 'AUTH_REQUIRED' });
      return;
    }
    const projectId = String(req.params.id || '').trim();
    if (!PROJECT_ID_PATTERN.test(projectId)) {
      res.status(400).json({ error: 'Geçersiz proje kimliği.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const payload =
      body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
        ? (body.payload as Record<string, unknown>)
        : null;
    if (!payload) {
      res.status(400).json({ error: 'Proje verisi (payload) eksik veya geçersiz.' });
      return;
    }

    try {
      const summary = store.upsertProject(user.id, {
        id: projectId,
        name: typeof body.name === 'string' ? body.name : String(payload.name ?? 'Adsız Proje'),
        aspectRatio:
          typeof body.aspectRatio === 'string'
            ? body.aspectRatio
            : typeof payload.aspectRatio === 'string'
              ? payload.aspectRatio
              : '16:9',
        durationSec:
          typeof body.durationSec === 'number'
            ? body.durationSec
            : typeof payload.duration === 'number'
              ? payload.duration
              : 0,
        clipCount:
          typeof body.clipCount === 'number'
            ? body.clipCount
            : Array.isArray(payload.clips)
              ? payload.clips.length
              : 0,
        captionCount:
          typeof body.captionCount === 'number'
            ? body.captionCount
            : Array.isArray(payload.captions)
              ? payload.captions.length
              : 0,
        payload,
      });
      res.json({ ok: true, project: summary });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'PROJECT_TOO_LARGE') {
        res.status(413).json({
          error: `Proje JSON verisi en fazla ${Math.round(MAX_PROJECT_PAYLOAD_BYTES / (1024 * 1024))} MB olabilir.`,
          code,
        });
        return;
      }
      if (code === 'PROJECT_LIMIT_REACHED') {
        res.status(409).json({
          error: `En fazla ${MAX_PROJECTS_PER_USER} senkronize proje saklayabilirsiniz. Eski bir projeyi silip tekrar deneyin.`,
          code,
        });
        return;
      }
      if (code === 'INVALID_PROJECT_ID') {
        res.status(400).json({ error: 'Geçersiz proje kimliği.', code });
        return;
      }
      console.error('[projects] save error:', err);
      res.status(500).json({ error: 'Proje kaydedilirken bir hata oluştu.' });
    }
  });

  app.delete('/api/projects/:id', (req, res) => {
    const user = auth.userFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Oturum açmanız gerekiyor.', code: 'AUTH_REQUIRED' });
      return;
    }
    const projectId = String(req.params.id || '').trim();
    if (!PROJECT_ID_PATTERN.test(projectId)) {
      res.status(400).json({ error: 'Geçersiz proje kimliği.' });
      return;
    }
    const deleted = store.deleteProject(user.id, projectId);
    if (!deleted) {
      res.status(404).json({ error: 'Proje bulunamadı.' });
      return;
    }
    res.json({ ok: true });
  });
}
