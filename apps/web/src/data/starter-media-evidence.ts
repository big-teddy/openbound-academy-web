// 2026-11-23: exact official embed IDs and English non-ASR YouTube tracks
// independently matched against the university's sessions. Never inherit
// caption evidence by course slug, lecture number, or playlist membership.
const mitCourse = "https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/";
const yaleCourse = "https://oyc.yale.edu/environmental-studies/evst-255";

const mitTranscripts = new Map([
  ["xAcTmDO6NTI", "1LrNFzx4f4UlMXOcxUUcqK2lCzQpaS-Bc"],
  ["UdEX0E9lIQM", "6100l-lecture-2-multi-version-4_1"],
  ["lzYrMcI92kw", "1jn58uDUTgM2Zg1YYoxK9CkiG-rAH9Fmh"],
  ["fWNZAw5Bmco", "1SVVezlb4h8tA4fKRJ41pWjsyaqdGdXvs"],
  ["OF2sr5e7PrY", "1sdzlNzf_U9Dl1VICMcDzaSFH3WDS2W3x"],
  ["PJ_5VNvJGtA", "1ZzX65dND58Lig0K6fcjTbpA5FiKIhAcx"],
  ["Qf6OVR8MLnU", "1NWsD4yStlMPsvHXGgvg0oT1zF13vXErk"],
  ["0fEJFRKJN4U", "1fkfiNALPDISPZW42aeW-nV_AJwXJ6fWN"],
  ["h5abkZ_Ch6c", "1lMet5GPIW1ZhnesX_FN2udiX7bcr0mJd"],
  ["Z4bm7xzYpKM", "1thJR8x0QK8HpwQ3OqOE-MVtYg_P0QZ_T"],
  ["hpsp-LQurco", "1We_TL7FBrn8k8Fh5XnBgrQuG6qDsI4is"],
  ["AZBxs3OvFrY", "1yicNRax_Y6uXUq1RhogtauUcSorMMd66"],
  ["qT3_7FMuv-U", "1tniTNqJJXR2M7JRpXHVinHY3MoCnxgyp"],
  ["lTgLOuaQsvk", "1U0kBprsi-v9QhXIZdGgvCZd92936dmcz"],
  ["Bbyp4VRbmyY", "1uFTx7VBCy0zz2tZxzgf-VjE9TAsYp_0k"],
  ["2XxGplWqXVQ", "1hkR9BnkJ6tULeV8uM23dCK3mIdAL-omX"],
  ["tsMrUdynbQQ", "1jlgqPffb0jTD1GJmYxnukqh0qw6RY0Wv"],
  ["gLnCmUkgUQk", "1H2sYXjAUBaCmU_W-8a9MZk-H-jYu14Za"],
  ["rgM7Z9BNm1s", "1jicSeVbkfCJ6PQAOsX0o52Z998OZwDoD"],
  ["-wyc5FwzkcM", "1l8mjRn1hi9LyjpsOLlLbZwxdsseNS_va"],
  ["lvp4NfED6K4", "1xvoC1C2Y-utkqO-wB9gc4lhFPNpM5Zjj"],
  ["RJhoT5PEf_0", "1A8qBYXfGlrh1AzmvG-kNRw4M5bppdQ-_"],
  ["loX34ct0hxs", "1xR3e2ychp7hYL-4PwrUUucM6a_hYVwvo"],
  ["R8Rw9mIa7JQ", "1VUHQTtGcGveZjWvzAwGFp2hH-QuimE7-"],
  ["Jov7G7IpuLo", "1cvnthuuvW853odAxpelaAUZkddb8M-tf"],
  ["4H0GXzQ41t0", "1Jf1_GNVjvRScJqmNBDRrxyK6igxPavZg"],
]);

const yaleSessions = new Map((
  "3DyRdQ_Nih0 R8BG-MJErSM CRuZa_kJlew iUaJB7z2yJ0 xm6xTAbMXck zKS3Ul-kuaw FMlxKKtd3zE LqcN3bk54mc " +
  "gSrHJKUYNxo kRDLZQiZz0E 22VZxGnAnKk XswiS8KN7dw q4AJ5McDhIE lIeWf8Oki2A CTMDkjd2u9c tJz7UEMvrBc " +
  "8mObWsofBXY Jpxa_41hiX0 Q5VGZL3xqDI VQJPzq8aLvU nMF2Sd0rS4w wpDodpl8se4 wT_q2YACfwI fvbHwDujydM"
).split(" ").map((id, index) => [id, index + 1]));

export function getVerifiedStarterTranscript(videoId: string) {
  const filename = mitTranscripts.get(videoId);
  if (filename) return { href: `${mitCourse}${filename}_transcript.pdf`, fileType: "PDF" };
  const number = yaleSessions.get(videoId);
  return number ? { href: `${yaleCourse}/lecture-${number}#transcript-top`, fileType: "웹" } : null;
}
