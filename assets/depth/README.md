# Local depth inference

Three weights-*.js files package the unmodified quantized ONNX weights from [Depth Anything V2 Small](https://huggingface.co/onnx-community/depth-anything-v2-small/blob/4472b7362082ad9968fee890ca0f1e5aca36b93d/onnx/model_quantized.onnx) in base64. See Apache-2.0.txt. Original model by the Depth Anything V2 authors, ONNX conversion by the ONNX Community.

runtime.js packages the JS, module loader and WASM from onnxruntime-web 1.22.0 (ort.wasm.min.js, ort-wasm-simd-threaded.mjs and ort-wasm-simd-threaded.wasm). See ORT-LICENSE.txt and ThirdPartyNotices.txt. The wrappers permit local file previews without cross-origin requests.

Deploy all four scripts as static JavaScript, with compression and caching. Only the Build 3D mesh action requests them. If using a restrictive content security policy, the depth worker needs blob workers, blob module imports and WebAssembly compilation. No image upload service is involved.

Decoded ONNX SHA-256: fcf51f1b230362b28690bb9d1809bf0431f29cad20534e3f589bd7285547f20d
