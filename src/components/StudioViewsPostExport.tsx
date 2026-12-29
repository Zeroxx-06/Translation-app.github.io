import { useState } from 'react';
import { Download, Play, Trash2, X } from 'lucide-react';
import { VideoPreviewPlayer } from './VideoPreviewPlayer';
import { getLanguageByCode } from '../data/catalog';
import { formatBytes, formatTimecode } from '../utils/studioMath';
import type { HistoryEvent } from '../utils/api';
import type {
  AudioMixMode,
  ExportedOutput,
  StudioProject,
  StudioSettings,
  SubtitleExportMode,
} from '../types/studio';

type ToastFn = (msg: string, tone?: 'info' | 'success' | 'error') => void;

/* -------------------------------------------------------------------------- */
/*                            10. SUBTITLE STUDIO                             */
/* -------------------------------------------------------------------------- */
export function SubtitleStudioView({
  project,
  settings,
  onSaveProject,
  onToast,
}: {
  project: StudioProject | null;
  settings: StudioSettings;
  onSaveProject: (id: string, patch: Partial<StudioProject>) => Promise<void>;
  onToast: ToastFn;
}) {
  if (!project) {
    return <div className="panel-hairline rounded-xl p-8 text-sm text-[#A0A7B4]">Select a project to edit and style subtitles.</div>;
  }

  const style = project.subtitleStyle;
  const activeLang = project.activeTargetLanguage;

  const updateStyle = (patch: Partial<typeof style>) => {
    void onSaveProject(project.id, { subtitleStyle: { ...style, ...patch } });
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-8 space-y-4">
          <VideoPreviewPlayer
            src={project.sourceMediaUrl}
            poster={project.thumbnailUrl}
            videoWidth={project.width}
            videoHeight={project.height}
            durationSec={project.durationSec}
            segments={project.segments}
            activeSubtitleLangText={project.translationsByLang?.[activeLang]}
            subtitleStyle={style}
            showSubtitles={project.subtitleMode !== 'none'}
            watermark={settings.watermark}
          />

          {/* Editable Subtitle Cues */}
          <div className="panel-hairline rounded-xl divide-y divide-[#1A202B]">
            <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-white">
                Synchronized Cues ({getLanguageByCode(activeLang).name})
              </span>
              <div className="flex items-center gap-2">
                {(['srt', 'vtt', 'ass'] as const).map((fmt) => (
                  <a
                    key={fmt}
                    href={`/api/projects/${encodeURIComponent(project.id)}/subtitles/${fmt}?lang=${encodeURIComponent(activeLang)}`}
                    className="px-2.5 py-1 rounded border border-[#252B36] text-xs font-mono uppercase text-[#E4E7EC] hover:border-[#B7F36B] hover:text-[#B7F36B]"
                  >
                    {fmt}
                  </a>
                ))}
              </div>
            </div>
            {project.segments.map((seg) => {
              const current = project.translationsByLang?.[activeLang]?.[seg.id] ?? seg.translatedText ?? seg.sourceText;
              return (
                <div key={seg.id} className="p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                  <div className="sm:col-span-3 font-mono text-xs text-[#A0A7B4] tabular-nums">
                    {formatTimecode(seg.startSec)} → {formatTimecode(seg.endSec)}
                  </div>
                  <input
                    type="text"
                    defaultValue={current}
                    key={`${seg.id}-${current}`}
                    onBlur={(e) => {
                      const nextMap = { ...(project.translationsByLang?.[activeLang] || {}), [seg.id]: e.target.value };
                      void onSaveProject(project.id, {
                        translationsByLang: { ...project.translationsByLang, [activeLang]: nextMap },
                        segments: project.segments.map((s) => (s.id === seg.id ? { ...s, translatedText: e.target.value } : s)),
                      });
                      onToast('Subtitle cue updated.', 'success');
                    }}
                    className="sm:col-span-9 input-studio rounded px-3 py-1.5 text-sm"
                  />
                </div>
              );
            })}
          </div>
        </div>

        <div className="xl:col-span-4 panel-hairline rounded-xl p-5 space-y-4 h-fit">
          <h2 className="text-base font-semibold text-white">Subtitle Styling & Mode</h2>

          <div className="space-y-1.5">
            <label htmlFor="sub-mode" className="block text-xs text-[#A0A7B4]">Export mode</label>
            <select
              id="sub-mode"
              value={project.subtitleMode}
              onChange={(e) => void onSaveProject(project.id, { subtitleMode: e.target.value as SubtitleExportMode })}
              className="input-studio w-full rounded-lg px-3 py-2 text-sm"
            >
              <option value="burned_in">Permanently burned-in</option>
              <option value="sidecar">Separate file (SRT / VTT / ASS)</option>
              <option value="none">No subtitles</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="sub-font" className="block text-xs text-[#A0A7B4]">Font family</label>
            <select
              id="sub-font"
              value={style.fontFamily}
              onChange={(e) => updateStyle({ fontFamily: e.target.value })}
              className="input-studio w-full rounded-lg px-3 py-2 text-sm"
            >
              <option value="Noto Sans Devanagari">Noto Sans Devanagari (Nepali / Hindi)</option>
              <option value="DejaVu Sans">DejaVu Sans (Latin / Cyrillic)</option>
              <option value="Noto Kufi Arabic">Noto Kufi Arabic (Arabic / Urdu)</option>
              <option value="Unifont-JP">Unifont-JP (Japanese)</option>
              <option value="Noto Looped Thai">Noto Looped Thai (Thai)</option>
            </select>
          </div>

          <label className="block space-y-1 text-xs text-[#A0A7B4]">
            <span>Font size: <strong className="text-white font-mono">{style.fontSize}px</strong></span>
            <input type="range" min={26} max={72} value={style.fontSize} onChange={(e) => updateStyle({ fontSize: Number(e.target.value) })} className="w-full accent-[#B7F36B]" />
          </label>

          <label className="block space-y-1 text-xs text-[#A0A7B4]">
            <span>Background opacity: <strong className="text-white font-mono">{Math.round(style.backgroundOpacity * 100)}%</strong></span>
            <input type="range" min={0} max={0.95} step={0.05} value={style.backgroundOpacity} onChange={(e) => updateStyle({ backgroundOpacity: Number(e.target.value) })} className="w-full accent-[#B7F36B]" />
          </label>

          <label className="block space-y-1 text-xs text-[#A0A7B4]">
            <span>Outline width: <strong className="text-white font-mono">{style.outlineWidth}px</strong></span>
            <input type="range" min={0} max={6} value={style.outlineWidth} onChange={(e) => updateStyle({ outlineWidth: Number(e.target.value) })} className="w-full accent-[#B7F36B]" />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 text-xs text-[#A0A7B4]">
              <span>Text color</span>
              <input type="color" value={style.textColor} onChange={(e) => updateStyle({ textColor: e.target.value })} className="w-full h-9 rounded bg-transparent cursor-pointer" />
            </label>
            <label className="space-y-1 text-xs text-[#A0A7B4]">
              <span>Outline color</span>
              <input type="color" value={style.outlineColor} onChange={(e) => updateStyle({ outlineColor: e.target.value })} className="w-full h-9 rounded bg-transparent cursor-pointer" />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <select
              aria-label="Subtitle position"
              value={style.position}
              onChange={(e) => updateStyle({ position: e.target.value as 'bottom' | 'center' | 'top' })}
              className="input-studio rounded-lg px-3 py-2 text-sm"
            >
              <option value="bottom">Bottom</option>
              <option value="center">Center</option>
              <option value="top">Top</option>
            </select>
            <select
              aria-label="Subtitle alignment"
              value={style.alignment}
              onChange={(e) => updateStyle({ alignment: e.target.value as 'center' | 'left' | 'right' })}
              className="input-studio rounded-lg px-3 py-2 text-sm"
            >
              <option value="center">Center</option>
              <option value="left">Left</option>
              <option value="right">Right</option>
            </select>
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                         11. PREVIEW & SYNCHRONIZATION                      */
/* -------------------------------------------------------------------------- */
export function PreviewSyncView({
  project,
  settings,
  onSaveProject,
}: {
  project: StudioProject | null;
  settings: StudioSettings;
  onSaveProject: (id: string, patch: Partial<StudioProject>) => Promise<void>;
}) {
  const [playhead, setPlayhead] = useState(0);
  if (!project) {
    return <div className="panel-hairline rounded-xl p-8 text-sm text-[#A0A7B4]">Select a project to preview video and audio synchronization.</div>;
  }
  const mix = project.audioMix;
  const updateMix = (patch: Partial<typeof mix>) => {
    void onSaveProject(project.id, { audioMix: { ...mix, ...patch } });
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-8 space-y-4">
          <VideoPreviewPlayer
            src={project.sourceMediaUrl}
            poster={project.thumbnailUrl}
            videoWidth={project.width}
            videoHeight={project.height}
            durationSec={project.durationSec}
            segments={project.segments}
            activeSubtitleLangText={project.translationsByLang?.[project.activeTargetLanguage]}
            subtitleStyle={project.subtitleStyle}
            watermark={settings.watermark}
            showGuides
            onTimeUpdate={setPlayhead}
          />

          {/* Segment Synchronization Timeline */}
          <div className="panel-hairline rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between text-xs text-[#A0A7B4]">
              <span className="font-semibold text-white">Timeline Synchronization Tracks</span>
              <span className="font-mono tabular-nums">Playhead {formatTimecode(playhead)}</span>
            </div>
            <div className="relative h-14 bg-[#0B0E14] rounded-lg border border-[#1A202B] overflow-hidden">
              {project.segments.map((seg) => {
                const dur = Math.max(1, project.durationSec);
                const left = (seg.startSec / dur) * 100;
                const width = Math.max(2, ((seg.endSec - seg.startSec) / dur) * 100);
                return (
                  <div
                    key={seg.id}
                    title={`${seg.speaker}: ${seg.sourceText}`}
                    className="absolute top-2 bottom-2 rounded bg-[#B7F36B]/20 border border-[#B7F36B]/60 px-2 flex items-center text-[11px] text-white truncate"
                    style={{ left: `${left}%`, width: `${width}%` }}
                  >
                    {seg.speaker}
                  </div>
                );
              })}
              <div
                className="absolute top-0 bottom-0 w-[2px] bg-[#B7F36B]"
                style={{ left: `${Math.min(100, (playhead / Math.max(1, project.durationSec)) * 100)}%` }}
              />
            </div>
          </div>
        </div>

        <div className="xl:col-span-4 panel-hairline rounded-xl p-5 space-y-4 h-fit">
          <h2 className="text-base font-semibold text-white">Original Audio Preservation & Mix</h2>
          <div className="space-y-1.5">
            <label htmlFor="mix-mode" className="block text-xs text-[#A0A7B4]">Audio handling mode</label>
            <select
              id="mix-mode"
              value={mix.mode}
              onChange={(e) => updateMix({ mode: e.target.value as AudioMixMode })}
              className="input-studio w-full rounded-lg px-3 py-2 text-sm"
            >
              <option value="replace_dialogue">Remove original dialogue</option>
              <option value="keep_music">Keep original background music</option>
              <option value="keep_ambient">Keep background environmental sounds</option>
              <option value="mix_original">Mix original audio with translated speech</option>
            </select>
          </div>

          {[
            { label: 'Original audio', key: 'originalVolume' as const, val: mix.originalVolume },
            { label: 'Translated narration', key: 'translatedVolume' as const, val: mix.translatedVolume },
            { label: 'Background music', key: 'musicVolume' as const, val: mix.musicVolume },
            { label: 'Environmental sounds', key: 'ambientVolume' as const, val: mix.ambientVolume },
          ].map((ctrl) => (
            <label key={ctrl.key} className="block space-y-1 text-xs text-[#A0A7B4]">
              <span>{ctrl.label}: <strong className="text-white font-mono">{Math.round(ctrl.val * 100)}%</strong></span>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={ctrl.val}
                onChange={(e) => updateMix({ [ctrl.key]: Number(e.target.value) })}
                className="w-full accent-[#B7F36B]"
              />
            </label>
          ))}

          <label className="flex items-center justify-between gap-2 pt-2 border-t border-[#1A202B] text-sm text-white cursor-pointer">
            <span>Automatic audio ducking (FFmpeg sidechain)</span>
            <input
              type="checkbox"
              checked={mix.duckingEnabled}
              onChange={(e) => updateMix({ duckingEnabled: e.target.checked })}
              className="accent-[#B7F36B]"
            />
          </label>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                             12. EXPORT CENTER                              */
/* -------------------------------------------------------------------------- */
export function ExportCenterView({
  outputs,
  onDeleteOutput,
}: {
  outputs: ExportedOutput[];
  onDeleteOutput: (id: string) => Promise<void>;
}) {
  const [playingOutput, setPlayingOutput] = useState<ExportedOutput | null>(null);

  return (
    <div className="space-y-6">
      {playingOutput && (
        <div className="panel-hairline rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-[#252B36] flex items-center justify-between">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white truncate">{playingOutput.filename}</p>
              <p className="text-xs text-[#B7F36B] font-mono tabular-nums">
                FFprobe verified · {playingOutput.width}×{playingOutput.height} · {playingOutput.videoCodec}/{playingOutput.audioCodec} · {playingOutput.durationSec}s
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPlayingOutput(null)}
              aria-label="Close exported video player"
              className="p-2 text-[#A0A7B4] hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="bg-black flex items-center justify-center">
            <video src={playingOutput.downloadUrl} controls autoPlay className="w-full max-h-[480px]" />
          </div>
        </div>
      )}

      <div className="panel-hairline rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#252B36] flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">Verified MP4 Exports ({outputs.length})</h2>
        </div>
        {outputs.length === 0 ? (
          <div className="p-8 text-sm text-[#A0A7B4]">
            No exported MP4 files yet. Use New Translation or Batch Translation to render a real MP4 with synchronized audio, subtitles, and your FOREVER logo watermark.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[820px]">
              <thead>
                <tr className="border-b border-[#252B36] text-xs text-[#A0A7B4]">
                  <th className="py-3 px-4 font-medium">Project / File</th>
                  <th className="py-3 px-4 font-medium">Language</th>
                  <th className="py-3 px-4 font-medium">Resolution</th>
                  <th className="py-3 px-4 font-medium">Duration</th>
                  <th className="py-3 px-4 font-medium">Size</th>
                  <th className="py-3 px-4 font-medium">Verification</th>
                  <th className="py-3 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A202B] text-sm">
                {outputs.map((out) => (
                  <tr key={out.id} className="hover:bg-[#161B25]">
                    <td className="py-3 px-4">
                      <div className="text-white font-medium">{out.projectName}</div>
                      <div className="text-xs text-[#6C7484] font-mono truncate max-w-[260px]">{out.filename}</div>
                    </td>
                    <td className="py-3 px-4 text-[#E4E7EC]">{getLanguageByCode(out.language).name}</td>
                    <td className="py-3 px-4 font-mono tabular-nums text-[#E4E7EC]">{out.width}×{out.height}</td>
                    <td className="py-3 px-4 font-mono tabular-nums text-[#E4E7EC]">{formatTimecode(out.durationSec)}</td>
                    <td className="py-3 px-4 font-mono tabular-nums text-[#E4E7EC]">{formatBytes(out.fileSizeBytes)}</td>
                    <td className="py-3 px-4 text-xs">
                      <span className="text-[#B7F36B] font-medium">
                        {out.verifiedByFfprobe ? 'FFprobe OK' : 'Pending'}
                      </span>
                      <span className="text-[#6C7484]"> · {out.watermarkApplied ? 'Watermark' : 'No WM'}</span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => setPlayingOutput(out)}
                        className="inline-flex items-center gap-1 text-xs text-white hover:text-[#B7F36B]"
                      >
                        <Play className="w-3.5 h-3.5" /> Play
                      </button>
                      <a
                        href={`${out.downloadUrl}?download=1`}
                        className="inline-flex items-center gap-1 text-xs text-[#B7F36B] hover:underline"
                      >
                        <Download className="w-3.5 h-3.5" /> MP4
                      </a>
                      {out.srtPath && (
                        <a href={`/api/outputs/${encodeURIComponent(out.id)}/subtitle/srt`} className="text-xs text-[#A0A7B4] hover:text-white">
                          SRT
                        </a>
                      )}
                      {out.vttPath && (
                        <a href={`/api/outputs/${encodeURIComponent(out.id)}/subtitle/vtt`} className="text-xs text-[#A0A7B4] hover:text-white">
                          VTT
                        </a>
                      )}
                      {out.assPath && (
                        <a href={`/api/outputs/${encodeURIComponent(out.id)}/subtitle/ass`} className="text-xs text-[#A0A7B4] hover:text-white">
                          ASS
                        </a>
                      )}
                      <button
                        type="button"
                        aria-label={`Delete export ${out.filename}`}
                        onClick={() => void onDeleteOutput(out.id)}
                        className="text-[#6C7484] hover:text-red-400 align-middle"
                      >
                        <Trash2 className="w-3.5 h-3.5 inline" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                               13. HISTORY                                  */
/* -------------------------------------------------------------------------- */
export function HistoryView({ events }: { events: HistoryEvent[] }) {
  return (
    <div className="panel-hairline rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-[#252B36]">
        <h2 className="text-base font-semibold text-white">Processing History ({events.length})</h2>
      </div>
      <div className="divide-y divide-[#1A202B]">
        {events.map((ev) => {
          const color =
            ev.level === 'success' ? 'text-[#B7F36B]' : ev.level === 'error' ? 'text-red-400' : ev.level === 'warning' ? 'text-amber-300' : 'text-[#A0A7B4]';
          return (
            <div key={ev.id} className="px-5 py-3 flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <div className="min-w-0">
                <span className={`text-xs font-medium uppercase mr-2 ${color}`}>{ev.level}</span>
                <span className="text-[#E4E7EC]">{ev.message}</span>
              </div>
              <span className="font-mono text-xs text-[#6C7484] tabular-nums shrink-0">
                {new Date(ev.createdAt).toLocaleString()}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
