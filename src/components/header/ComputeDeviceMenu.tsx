import { Check, Cpu, RefreshCw } from 'lucide-react';
import type { ComputeDeviceMode, Language, StudioSettings } from '../../types/studio';

export interface ComputeDeviceMenuProps {
  gpuAdapterLabel: string;
  gpuAvailable: boolean;
  handleChangeComputeDevice: (mode: ComputeDeviceMode) => void;
  lang: Language;
  settings: StudioSettings;
}

export function ComputeDeviceMenu({
  gpuAdapterLabel,
  gpuAvailable,
  handleChangeComputeDevice,
  lang,
  settings,
}: ComputeDeviceMenuProps) {
  return (
    <div className="absolute right-0 top-full mt-1.5 w-72 bg-cc-surface border border-cc-strong rounded-lg shadow-2xl p-2 z-50">
      <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-cc-muted">
        {lang === 'tr' ? 'MODEL NEREDE ÇALIŞSIN' : 'COMPUTE DEVICE'}
      </p>

      <div className="space-y-1 mt-1">
        <button
          type="button"
          onClick={() => handleChangeComputeDevice('auto')}
          className={`w-full text-left px-2.5 py-2 rounded-md flex items-start gap-2.5 transition-colors ${
            settings.computeDevice === 'auto'
              ? 'bg-cc-hover text-cc-text'
              : 'hover:bg-cc-subtle text-cc-secondary'
          }`}
        >
          <span className="w-3.5 h-4 flex items-center justify-center shrink-0 mt-0.5">
            {settings.computeDevice === 'auto' && (
              <Check className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            )}
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium flex items-center gap-1.5">
              <RefreshCw className="w-3 h-3 text-cc-secondary" />
              {lang === 'tr' ? 'Otomatik' : 'Automatic'}
            </p>
            <p className="text-[11px] text-cc-muted leading-snug mt-0.5">
              {lang === 'tr'
                ? 'Ekran kartı varsa onu kullanır, sorun çıkarsa işlemciye geçer.'
                : 'Uses GPU when available, falls back to CPU if needed.'}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleChangeComputeDevice('webgpu')}
          className={`w-full text-left px-2.5 py-2 rounded-md flex items-start gap-2.5 transition-colors ${
            settings.computeDevice === 'webgpu'
              ? 'bg-cc-hover text-cc-text'
              : 'hover:bg-cc-subtle text-cc-secondary'
          }`}
        >
          <span className="w-3.5 h-4 flex items-center justify-center shrink-0 mt-0.5">
            {settings.computeDevice === 'webgpu' && (
              <Check className="w-3.5 h-3.5 text-cc-accent-ink" />
            )}
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium flex items-center gap-1.5">
              <Cpu className="w-3 h-3 text-cc-accent-ink" />
              {lang === 'tr' ? 'Ekran kartı (WebGPU)' : 'GPU (WebGPU)'}
            </p>
            <p className="text-[11px] text-cc-muted leading-snug mt-0.5">
              {lang === 'tr'
                ? gpuAvailable
                  ? 'En hızlısı.'
                  : 'Bu tarayıcıda WebGPU algılanmadı (WASM yedeği kullanılır).'
                : gpuAvailable
                  ? 'Fastest hardware acceleration.'
                  : 'WebGPU not detected in this browser.'}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleChangeComputeDevice('wasm')}
          className={`w-full text-left px-2.5 py-2 rounded-md flex items-start gap-2.5 transition-colors ${
            settings.computeDevice === 'wasm'
              ? 'bg-cc-hover text-cc-text'
              : 'hover:bg-cc-subtle text-cc-secondary'
          }`}
        >
          <span className="w-3.5 h-4 flex items-center justify-center shrink-0 mt-0.5">
            {settings.computeDevice === 'wasm' && (
              <Check className="w-3.5 h-3.5 text-[#2FB37E]" />
            )}
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium flex items-center gap-1.5">
              <Cpu className="w-3 h-3 text-[#2FB37E]" />
              {lang === 'tr' ? 'İşlemci (WASM)' : 'CPU (WASM)'}
            </p>
            <p className="text-[11px] text-cc-muted leading-snug mt-0.5">
              {lang === 'tr'
                ? 'Daha yavaş, ama her cihazda çalışır.'
                : 'Slower, but compatible with every device.'}
            </p>
          </div>
        </button>
      </div>

      <div className="mt-2 pt-2 border-t border-cc-border px-2 flex items-center justify-between text-[11px] text-cc-muted">
        <span className="truncate font-mono">
          {lang === 'tr' ? 'Şu an:' : 'Active:'}{' '}
          <span className="text-cc-secondary">
            {settings.computeDevice === 'wasm' ? 'WASM (CPU)' : gpuAdapterLabel}
          </span>
        </span>
      </div>
    </div>
  );
}
