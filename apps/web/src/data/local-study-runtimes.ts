import { createHash } from "node:crypto";
import type { Course } from "./catalog.ts";
import { getReviewedNativeRecording } from "./reviewed-native-recordings.ts";

// Local study demo only. YouTube contentDetails.duration checked 2026-12-14.
// Pins bind times to the edition, authority, ordered required lessons and video
// IDs. Optional orientation videos never contribute to the total. Recheck
// before refreshing; these fixtures are not a production catalog or a feed.
const samples: Readonly<Record<string, { pin: string; seconds: number[] }>> = {
  "yale-phys-200": {
    pin: "daa257090184fff884247c4c6cbefe442cc86be318de6c235eb8816eda171e53",
    seconds: [
      4401, 4009, 4102, 4045, 4216, 4261, 4330, 4330, 4431, 4527, 4394, 4282,
      4107, 4355, 4304, 4419, 4440, 4504, 4314, 4352, 4288, 4481, 4270, 4308,
    ],
  },
  "mit-8-01sc": {
    pin: "bf47ad3dbfb44487cea9c7698782250b6e5ffecafd439cc75a820c2a59e76f31",
    seconds: [
      67, 134, 64, 40, 98, 96, 186, 145, 208, 138, 340, 188, 206, 269,
      225, 1354, 137, 372, 320, 372, 52, 35, 256, 435, 566, 278, 415, 526,
      289, 198, 200, 257, 298, 596, 360, 215, 362, 331, 230, 216, 240, 381,
      285, 197, 457, 40, 630, 427, 223, 244, 521, 216, 934, 64, 52, 61,
      78, 292, 506, 650, 441, 196, 398, 285, 546, 334, 318, 272, 434, 175,
      351, 256, 243, 117, 388, 180, 129, 228, 300, 170, 330, 208, 310, 307,
      161, 224, 380, 290, 116, 67, 467, 290, 121, 325, 351, 359, 339, 317,
      150, 104, 420, 591, 234, 301, 320, 460, 356, 334, 448, 328, 239, 442,
      322, 252, 314, 287, 633, 223, 429, 323, 285, 406, 181, 159, 194, 387,
      260, 341, 251, 332, 338, 592, 309, 475, 124, 284, 546, 206, 440, 662,
      225, 457, 159, 188, 370, 207, 420, 251, 342, 154, 179, 236, 222, 38,
      493, 198, 144, 148, 357, 218, 248, 365, 44, 373, 186, 466, 254, 415,
    ],
  },
  "mit-6-006": {
    pin: "f70d0d8711b15c8adccf5dbd34f3260efd710893548d4f8ba97b5173d1110644",
    seconds: [
      3202, 2932, 3080, 3152, 3160, 3119, 3129, 3076, 3167, 3055, 2844, 3077, 3048, 3031,
      3195, 3086, 2931, 3196, 3107, 3132, 3161, 2960, 3072, 2806,
    ],
  },
  "mit-18-06": {
    pin: "76f6fa4b979e4c1745997b617ac869921266b6e2335178eedbc58c355485c153",
    seconds: [
      2389, 2862, 2809, 2885, 2862, 2761, 2600, 2840, 3014, 2960, 2756, 2877, 2860, 2988,
      2931, 2885, 2950, 2952, 3197, 3061, 3083, 3110, 3063, 3072, 2900, 2632, 2872, 3040,
      2756, 2429, 2967, 3014, 2826, 2513, 2606,
    ],
  },
  "yale-econ-252": {
    pin: "a50814e6033ff1ebbcbf0467a512fce6dd2fe1afc7a4f447489131b234df96b1",
    seconds: [
      4452, 4184, 4529, 4681, 4396, 4312, 4065, 4517, 4600, 4124, 4683, 4588, 4403, 4249,
      4357, 3771, 4317, 4292, 4279, 4405, 4162, 4354, 4552,
    ],
  },
  "stanford-cs229": {
    pin: "0462cbf806a063213e95c724560a288b2addd5f8f554bb6de9016e1ea0d01b7f",
    seconds: [
      4120, 4576, 4394, 4387, 4531, 4389, 4545, 4639, 4459, 4376, 4939, 4463, 4497, 4840,
      4638, 4386, 4620, 4598, 4555, 4600,
    ],
  },
  "mit-14-310x": {
    pin: "fa3888d328d237ed924a2fe5431c23d1ea6b36f96f49728bbf9687f426c92626",
    seconds: [
      3643, 4075, 4329, 5034, 4126, 3557, 4815, 4732, 4108, 4528, 4424, 4014, 4576, 4558,
      4766, 4978, 4825, 2460, 4803, 4825, 4162, 4239, 4922,
    ],
  },
  "mit-6-s897": {
    pin: "2bc538a32640772f22a92e8cf365e564a4f90e9864e20e9899496c734a899719",
    seconds: [
      4242, 4808, 5007, 4365, 4808, 4861, 4538, 5004, 4966, 4883, 4816, 3334, 2475, 4723,
      3737, 4628, 3313, 4871, 4349, 5091, 4827, 4878, 4675, 4516, 4722,
    ],
  },
  "mit-8-701": {
    pin: "e710a90ebb235a18fbfe4d544d19c283db058715547c5156b7573cd119994468",
    seconds: [
      961, 840, 348, 921, 305, 424, 354, 330, 457, 234, 435, 410, 269, 150,
      677, 138, 397, 342, 210, 393, 338, 364, 184, 467, 351, 262, 624, 410,
      283, 322, 568, 410, 351, 592, 414, 236, 585, 565, 471, 557, 140, 804,
      222, 336, 494, 305, 318, 338, 672, 337, 442, 326, 571, 625, 558, 392,
      283, 327, 566, 1034, 567, 385, 1438,
    ],
  },
};

function stamp(seconds: number) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return (hours ? hours + ":" + pad(minutes) : String(minutes)) + ":" + pad(seconds % 60);
}

export function withStudyTimes<T extends Course>(course: T, now = Date.now()): T {
  if (course.catalogBinding || course.releaseStatus) return course;
  if (course.id === "oxford-general-philosophy") {
    return { ...course, syllabus: course.syllabus.map(lesson => {
      const time = lesson.playback.kind === "video" && getReviewedNativeRecording(lesson.playback)?.seconds;
      return time ? { ...lesson, duration: stamp(time) } : lesson;
    }) };
  }
  if (!Object.hasOwn(samples, course.id)) return course;
  const since = now - Date.parse("2026-12-14T00:00:00Z");
  if (!Number.isFinite(since) || since < 0 || since >= 30 * 86_400_000) return course;
  const { seconds, pin } = samples[course.id];
  const order = course.syllabus.filter(l => !l.optional).map(({ id, playback }) =>
    [id, playback.kind === "youtube" ? playback.videoId : null]);
  const identity = [course.id, course.edition, course.sourceUrl, order, seconds];
  if (seconds.length !== order.length ||
      createHash("sha256").update(JSON.stringify(identity)).digest("hex") !== pin) return course;
  let i = 0;
  const syllabus = course.syllabus.map(lesson => {
    if (lesson.optional || lesson.playback.kind !== "youtube") return lesson;
    const length = seconds[i++];
    return { ...lesson, duration: stamp(length), videoRuntimeEvidence: {
      videoId: lesson.playback.videoId, seconds: length,
    } };
  });
  return { ...course, syllabus };
}
