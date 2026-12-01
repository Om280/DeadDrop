import type { ModelManifest } from '../model.ts'

/**
 * PP-OCRv6 small (Apache-2.0), pinned to immutable Hugging Face commits. inference.onnx SHA-256 is the upstream
 * LFS oid; inference.yml bytes were matched against their git blob id and the SHA-256 of those bytes is recorded.
 */
export const OCR_DET: ModelManifest = {
  repo: 'PaddlePaddle/PP-OCRv6_small_det_onnx',
  revision: '28fe5895c24fd108c19eb3e8479f4ab385fbfc62',
  files: [
    { path: 'inference.onnx', size: 9880512, sha256: 'd73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e' },
    { path: 'inference.yml', size: 885, sha256: '193f435274bf9f0b5f71a929bbfbcf148282df7e633b34e7c373e8f44741b516' },
  ],
}

export const OCR_REC: ModelManifest = {
  repo: 'PaddlePaddle/PP-OCRv6_small_rec_onnx',
  revision: 'b8f84f0b80c529de40b4fbb3544b84fa7233a513',
  files: [
    { path: 'inference.onnx', size: 21159378, sha256: '5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634' },
    { path: 'inference.yml', size: 150579, sha256: 'ab078671bb49f06228eadccd34f1bb501e157f7a047095ffb943ba81512c77d1' },
  ],
}

export const OCR_ID = 'PP-OCRv6-small@28fe5895+b8f84f0b'
