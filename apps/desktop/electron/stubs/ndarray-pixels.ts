// @gltf-transform/functions가 import하는 ndarray-pixels의 Node 빌드는 sharp(네이티브)를 최상위에서 불러온다.
// 패키지 앱에는 sharp 바이너리가 없어 main이 시작하자마자 죽으므로, main 번들에서는 이 스텁으로 바꾼다.
// Drift는 텍스처 픽셀 처리(textureCompress·palette 등)를 쓰지 않는다. 쓰게 되면 sharp 패키징부터 해결할 것.
function unsupported(): never {
  throw new Error("[drift] texture pixel processing is not available (sharp is not bundled)");
}

export async function getPixels(..._args: unknown[]): Promise<never> {
  return unsupported();
}

export async function savePixels(..._args: unknown[]): Promise<never> {
  return unsupported();
}
