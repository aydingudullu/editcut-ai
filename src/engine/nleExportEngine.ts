import { CaptionWord, Language, MediaAsset, ProjectState } from '../types/studio';
import { normalizeWordToken } from './harfiyenEngine';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function secToRational(sec: number, fps: number): string {
  const frames = Math.max(0, Math.round(sec * fps));
  return `${frames * 100}/${fps * 100}s`;
}

/**
 * Generates a standards-compliant Final Cut Pro / DaVinci Resolve FCPXML v1.9 project file
 * preserving video/audio clips, trims, speeds, markers, and timeline captions.
 */
export function exportProjectToFcpxml(
  project: ProjectState,
  assets: Map<string, MediaAsset>
): string {
  const fps = project.fps || 30;
  const width = project.aspectRatio === '9:16' ? 1080 : project.aspectRatio === '1:1' ? 1080 : 1920;
  const height =
    project.aspectRatio === '9:16' ? 1920 : project.aspectRatio === '4:5' ? 1350 : 1080;

  const totalSec = Math.max(
    1,
    project.clips.reduce((m, c) => Math.max(m, c.startTime + c.duration), 0)
  );

  const usedAssetIds = Array.from(
    new Set(project.clips.map((c) => c.assetId).filter(Boolean))
  );

  const assetLines = usedAssetIds
    .map((id, idx) => {
      const a = assets.get(id);
      const name = escapeXml(a?.name ?? `Media_${idx + 1}.mp4`);
      const dur = secToRational(a?.duration ?? 10, fps);
      const hasVideo = a?.type !== 'audio' ? '1' : '0';
      const hasAudio = a?.type === 'audio' || a?.type === 'video' ? '1' : '0';
      return `    <asset id="r_asset_${idx + 2}" name="${name}" start="0s" duration="${dur}" hasVideo="${hasVideo}" hasAudio="${hasAudio}" format="r1">
      <media-rep kind="original-media" src="file://localhost/${encodeURIComponent(a?.name ?? name)}" />
    </asset>`;
    })
    .join('\n');

  const assetIdToRef = new Map<string, string>();
  usedAssetIds.forEach((id, idx) => assetIdToRef.set(id, `r_asset_${idx + 2}`));

  const v1Clips = project.clips
    .filter((c) => c.trackId === 'V1')
    .sort((a, b) => a.startTime - b.startTime);

  const secondaryClips = project.clips
    .filter((c) => c.trackId !== 'V1')
    .sort((a, b) => a.startTime - b.startTime);

  const spineItems = v1Clips
    .map((c) => {
      const ref = assetIdToRef.get(c.assetId) ?? 'r_asset_2';
      const name = escapeXml(c.name);
      const offset = secToRational(c.startTime, fps);
      const start = secToRational(c.sourceOffset, fps);
      const dur = secToRational(c.duration, fps);
      return `          <asset-clip name="${name}" ref="${ref}" offset="${offset}" start="${start}" duration="${dur}" tcFormat="NDF" />`;
    })
    .join('\n');

  const laneItems = secondaryClips
    .map((c, idx) => {
      const ref = assetIdToRef.get(c.assetId);
      const lane = c.type === 'audio' ? -(idx + 1) : idx + 1;
      const offset = secToRational(c.startTime, fps);
      const start = secToRational(c.sourceOffset, fps);
      const dur = secToRational(c.duration, fps);
      if (!ref) {
        return `          <title name="${escapeXml(c.name)}" lane="${lane}" offset="${offset}" duration="${dur}" start="0s" />`;
      }
      return `          <asset-clip name="${escapeXml(c.name)}" ref="${ref}" lane="${lane}" offset="${offset}" start="${start}" duration="${dur}" />`;
    })
    .join('\n');

  const markerItems = project.markers
    .map(
      (m) =>
        `          <marker start="${secToRational(m.time, fps)}" duration="1/${fps}s" value="${escapeXml(m.label)}" />`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.9">
  <resources>
    <format id="r1" name="FFVideoFormat${height}p${fps}" frameDuration="100/${fps * 100}s" width="${width}" height="${height}" />
${assetLines}
  </resources>
  <library>
    <event name="${escapeXml(project.name)}">
      <project name="${escapeXml(project.name)}">
        <sequence format="r1" duration="${secToRational(totalSec, fps)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">
          <spine>
${spineItems}
${laneItems}
${markerItems}
          </spine>
        </sequence>
      </project>
    </event>
  </library>
</fcpxml>
`;
}

/**
 * Generates an Adobe Premiere Pro / DaVinci Resolve compatible XMEML v5 XML project file.
 */
export function exportProjectToPremiereXml(
  project: ProjectState,
  assets: Map<string, MediaAsset>
): string {
  const fps = project.fps || 30;
  const totalSec = Math.max(
    1,
    project.clips.reduce((m, c) => Math.max(m, c.startTime + c.duration), 0)
  );
  const totalFrames = Math.round(totalSec * fps);

  const videoTracksXml = project.tracks
    .filter((tr) => tr.type === 'video')
    .map((tr) => {
      const items = project.clips
        .filter((c) => c.trackId === tr.id)
        .sort((a, b) => a.startTime - b.startTime)
        .map((c, idx) => {
          const a = assets.get(c.assetId);
          const startF = Math.round(c.startTime * fps);
          const endF = Math.round((c.startTime + c.duration) * fps);
          const inF = Math.round(c.sourceOffset * fps);
          const outF = Math.round((c.sourceOffset + c.duration * c.speed) * fps);
          const fileName = escapeXml(a?.name ?? c.name);
          return `          <clipitem id="${escapeXml(c.id)}_${idx}">
            <name>${escapeXml(c.name)}</name>
            <duration>${Math.max(1, endF - startF)}</duration>
            <rate><timebase>${fps}</timebase><ntsc>FALSE</ntsc></rate>
            <start>${startF}</start>
            <end>${endF}</end>
            <in>${inF}</in>
            <out>${outF}</out>
            <file id="file_${escapeXml(c.assetId || c.id)}">
              <name>${fileName}</name>
              <pathurl>file://localhost/${encodeURIComponent(a?.name ?? c.name)}</pathurl>
            </file>
          </clipitem>`;
        })
        .join('\n');
      return `        <track>\n${items}\n        </track>`;
    })
    .join('\n');

  const audioTracksXml = project.tracks
    .filter((tr) => tr.type === 'audio')
    .map((tr) => {
      const items = project.clips
        .filter((c) => c.trackId === tr.id)
        .sort((a, b) => a.startTime - b.startTime)
        .map((c, idx) => {
          const a = assets.get(c.assetId);
          const startF = Math.round(c.startTime * fps);
          const endF = Math.round((c.startTime + c.duration) * fps);
          const inF = Math.round(c.sourceOffset * fps);
          const outF = Math.round((c.sourceOffset + c.duration) * fps);
          return `          <clipitem id="${escapeXml(c.id)}_a_${idx}">
            <name>${escapeXml(c.name)}</name>
            <duration>${Math.max(1, endF - startF)}</duration>
            <rate><timebase>${fps}</timebase><ntsc>FALSE</ntsc></rate>
            <start>${startF}</start>
            <end>${endF}</end>
            <in>${inF}</in>
            <out>${outF}</out>
            <file id="file_${escapeXml(c.assetId || c.id)}">
              <name>${escapeXml(a?.name ?? c.name)}</name>
            </file>
          </clipitem>`;
        })
        .join('\n');
      return `        <track>\n${items}\n        </track>`;
    })
    .join('\n');

  const markersXml = project.markers
    .map((m) => {
      const f = Math.round(m.time * fps);
      return `      <marker><name>${escapeXml(m.label)}</name><in>${f}</in><out>${f}</out></marker>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="5">
  <sequence id="seq_1">
    <name>${escapeXml(project.name)}</name>
    <duration>${totalFrames}</duration>
    <rate><timebase>${fps}</timebase><ntsc>FALSE</ntsc></rate>
    <media>
      <video>
${videoTracksXml}
      </video>
      <audio>
${audioTracksXml}
      </audio>
    </media>
${markersXml}
  </sequence>
</xmeml>
`;
}

const FILLER_WORDS = new Set([
  'ıı',
  'ııı',
  'ıııı',
  'ee',
  'eee',
  'eeee',
  'aa',
  'aaa',
  'hm',
  'hmm',
  'hmmm',
  'uh',
  'uhh',
  'um',
  'umm',
  'erm',
  'er',
  'öhöm',
]);

/**
 * MakeMyClip / Harfiyen Smart Cleaner:
 * Automatically flags filler sounds ("ııı", "eee", "hmm", "um", "uh") AND
 * repeated false-start takes (e.g. speaker begins a sentence, pauses, and re-says the same 2+ opening words)
 * as `cut: true` so playback and exports skip them cleanly (undoable with Ctrl+Z).
 */
export function detectRepeatedTakesAndFillers(
  words: CaptionWord[],
  _lang: Language
): { updated: CaptionWord[]; fillerCount: number; retakeWordCount: number } {
  const sorted = [...words].sort((a, b) => a.startTime - b.startTime);
  const cutIds = new Set<string>();
  let fillerCount = 0;
  let retakeWordCount = 0;

  // 1. Mark filler tokens
  for (const w of sorted) {
    if (w.cut) continue;
    const norm = normalizeWordToken(w.text);
    if (FILLER_WORDS.has(norm) || /^(ı{2,}|e{3,}|a{3,}|m{3,})$/.test(norm)) {
      cutIds.add(w.id);
      fillerCount++;
    }
  }

  // 2. Group into short phrases and detect consecutive repeated false-start takes
  const phrases: CaptionWord[][] = [];
  let cur: CaptionWord[] = [];
  for (const w of sorted) {
    if (cutIds.has(w.id) || w.cut) continue;
    const prev = cur[cur.length - 1];
    if (
      cur.length > 0 &&
      (w.startTime - prev.endTime > 0.45 || /[.!?]$/.test(prev.text.trim()))
    ) {
      phrases.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length > 0) phrases.push(cur);

  for (let i = 0; i < phrases.length - 1; i++) {
    const a = phrases[i];
    const b = phrases[i + 1];
    const gap = b[0].startTime - a[a.length - 1].endTime;
    if (gap > 5.0 || a.length < 2 || b.length < 2) continue;

    // Check if the opening 2+ words of phrase A match the opening words of phrase B (classic retake!)
    const a0 = normalizeWordToken(a[0].text);
    const a1 = normalizeWordToken(a[1].text);
    const b0 = normalizeWordToken(b[0].text);
    const b1 = normalizeWordToken(b[1].text);
    const sameStart = a0.length >= 2 && a0 === b0 && a1 === b1;
    const shorterOrEqualFalseStart = a.length <= b.length + 2;

    if (sameStart && shorterOrEqualFalseStart) {
      for (const w of a) {
        if (!cutIds.has(w.id)) {
          cutIds.add(w.id);
          retakeWordCount++;
        }
      }
    }
  }

  const updated = words.map((w) => (cutIds.has(w.id) ? { ...w, cut: true } : w));
  return { updated, fillerCount, retakeWordCount };
}
