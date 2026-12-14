export type Subject =
  | "전체"
  | "컴퓨터과학"
  | "수학"
  | "물리학"
  | "심리학"
  | "철학"
  | "경영학"
  | "경제학"
  | "건축·디자인"
  | "데이터과학"
  | "환경·정책";

export type LessonPlayback =
  | {
      kind: "youtube";
      videoId: string;
      sourceUrl: string;
      watchUrl: string;
      providerLabel: "YouTube";
      verifiedAt: string;
    }
  | {
      kind: "video";
      mediaUrl: string;
      sourceUrl: string;
      providerLabel: string;
      verifiedAt: string;
    }
  | {
      kind: "external";
      sourceUrl: string;
      providerLabel: string;
      reason: "embed-disabled" | "media-binding-pending" | "age-restricted";
      verifiedAt: string;
    };

export type LearningResource = {
  id: string;
  title: string;
  officialUrl: string;
  resourceType: string;
  scope: "lecture" | "course";
  fileType: string | null;
  availability: "available" | "unavailable";
};

export type Lesson = {
  id: string;
  sourceLabel: string;
  /** Explicit university number shared by multiple recordings on a single page. */
  sourceGroupLabel?: string;
  title: string;
  duration: string | null;
  /** Reviewed length of this exact YouTube video, not the edition's estimated study time. */
  videoRuntimeEvidence?: { videoId: string; seconds: number };
  /** Per-video evidence supplied with the recording, not inherited by slot. */
  videoLanguageEvidence?: { videoId: string; audio: "en"; captions: "en" };
  kind: "강의" | "주차" | "특강";
  availability: "official-source" | "temporarily-unavailable";
  playback: LessonPlayback;
  optional?: boolean;
  resources?: LearningResource[];
  catalogBinding?: {
    lectureId: number;
    sourceItemId: string;
  };
};

export type CourseThumbnail = {
  kind: "youtube-original" | "official-source" | "editorial";
  url: string;
  attribution: string;
  providerLabel: string;
  sourceId?: string;
  width?: number;
  height?: number;
  fetchedAt?: string;
  refreshDueAt?: string;
};

export type CatalogFormat =
  | "course"
  | "lecture_series"
  | "seminar_series"
  | "special_lecture"
  | "workshop"
  | "conference";

export type AcademicStage =
  | "undergraduate"
  | "graduate"
  | "professional"
  | "public"
  | "unknown";

export type NormalizedCourseLevel =
  | "introductory"
  | "intermediate"
  | "advanced"
  | "mixed"
  | "unknown";

export type CompletenessStatus =
  | "complete"
  | "representative"
  | "partial"
  | "unknown";

export type Course = {
  id: string;
  title: string;
  /** Separately reviewed public presentation; never replaces the official title. */
  publishedPresentation?: {
    canonicalTitleAtReview: string;
    koreanTitle: string;
    revision: number;
  };
  /** Local validation copy, kept on its fixture rather than in the public title table. */
  reviewedFixtureTitle?: { courseId: string; originalTitle: string; koreanTitle: string };
  courseCode: string;
  university: string;
  /** Name shown in this catalog's university directory, when available. */
  universityOfficialName?: string;
  source: string;
  sourceUrl: string;
  subject: Exclude<Subject, "전체">;
  catalogFormat: CatalogFormat;
  /** Reviewed official purpose; a lecture-series format alone does not imply an event. */
  lectureSeriesContext?: "academic-course" | "public-program" | "unknown";
  academicStage: AcademicStage;
  normalizedLevel: NormalizedCourseLevel;
  completenessStatus: CompletenessStatus;
  /** An official course edition can still be releasing recordings. */
  releaseStatus?: "ongoing";
  /** Course-level provider statement; not a per-video caption audit. */
  officialLanguage?: { audio?: "en"; captions?: "en" };
  level: string;
  lessons: number;
  /** Set only by a pinned outline review, never inferred from duration or a slug. */
  segmentReview?: {
    courseId: string;
    edition: string;
    sourceUrl: string;
    teachingUnits?: number;
    byLesson: Readonly<Record<string, {
      position: number;
      videoId: string;
      sourceLabel: string;
      sourceUrl: string;
    }>>;
  };
  /** Some official inventories count resources as well as lectures. */
  sourceCountUnit?: "lecture" | "item";
  duration: string;
  totalDuration: string;
  /** Wide editorial artwork for feature stages and immersive detail headers. */
  image: string;
  imagePosition?: string;
  /** Source-preserving artwork for catalog, search and learning thumbnails. */
  thumbnail: CourseThumbnail;
  description: string;
  badge?: string;
  instructors: string[];
  edition: string;
  completeness: string;
  audience: string;
  prerequisites: string;
  /** Optional edition-bound proof of an explicitly stated absence of prerequisites.
   * The citation belongs to this edition, not to every course with the same slug. */
  prerequisiteReview?: {
    courseId: string;
    university: string;
    courseCode: string;
    edition: string;
    courseUrl: string;
    requirement: "none";
    sourceKind: "syllabus" | "instructor-transcript";
    citationUrl: string;
  };
  materials: string[];
  resources?: LearningResource[];
  learningOutcomes: string[];
  syllabus: Lesson[];
  lastVerified: string;
  playbackCapability: "embedded" | "mixed" | "external";
  catalogBinding?: {
    learningObjectId: number;
    courseEditionId: number;
    courseRevisionId: number;
    /** The edition may be complete upstream even if the active revision is not in reviewed order. */
    unreviewedRequiredOrder?: true;
    /** Only on fresh server reads for the review workflow; never a credential. */
    reviewBindingDigest?: string;
  };
};

export type CourseRecommendation = {
  course: Course;
  relation: "alternative" | "same-university";
  label: "같은 주제의 다른 강의" | "같은 대학의 다른 강의";
  reason: string;
  evidence: string;
};

export type CatalogChangeEventType =
  | "new_learning_object"
  | "new_to_openbound"
  | "new_edition"
  | "new_session"
  | "major_update";

export type CatalogChangeEvent = {
  id: string;
  courseId: string;
  courseEditionId: number | null;
  lectureId: number | null;
  targetLessonId: string | null;
  eventType: CatalogChangeEventType;
  title: string;
  summary: string;
  learnerImpact: string;
  occurredAt: string;
  sourcePublishedAt: string | null;
  verifiedAt: string;
};

export type Spotlight = Course & {
  /** Active publication row, not a copy fallback or a local QA selection. */
  editorialSelection?: true;
  eyebrow: string;
  headline: string;
  shortDescription: string;
};

export type UniversitySummary = {
  shortName: string;
  name: string;
  source: string;
  count: string;
  monogram: string;
};

export type HomeCatalog = {
  courses: Course[];
  changeEvents: CatalogChangeEvent[];
  spotlights: Spotlight[];
  subjects: Subject[];
  universities: UniversitySummary[];
  // Only a successful read can assert that a publication is absent.
  source: "supabase" | "local-fixture" | "unavailable";
  /** Set only by the opt-in local QA adapter; never an authorization or readiness signal. */
  localPreview?: true;
};

const spotlightEntries: Spotlight[] = [
  {
    id: "mit-8-01sc",
    eyebrow: "기초를 단단하게 만드는 공개강의",
    headline: "Classical Mechanics",
    title: "Classical Mechanics",
    courseCode: "8.01SC",
    university: "MIT",
    source: "MIT OpenCourseWare",
    sourceUrl:
      "https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/",
    subject: "물리학",
    catalogFormat: "course",
    academicStage: "undergraduate",
    normalizedLevel: "introductory",
    completenessStatus: "complete",
    level: "학부 기초",
    lessons: 38,
    duration: "학기 전체 강의",
    totalDuration: "총 길이 집계 중",
    image: "/images/mechanics-spotlight.png",
    imagePosition: "center",
    thumbnail: youtubeThumbnail("i4u7SZjoAs4", "MIT OpenCourseWare"),
    shortDescription:
      "힘과 운동의 원리를 시연, 문제 풀이, 강의 노트와 함께 차근차근 이해합니다.",
    description:
      "MIT OpenCourseWare가 공식 공개한 고전역학 강의입니다. 원본의 주차 구조와 수업 자료를 함께 보존합니다.",
    badge: "원본 완결",
    instructors: ["MIT Physics teaching team"],
    edition: "Fall 2016",
    completeness: "38개 수업 · 주차별 구성",
    audience: "대학 수준의 고전역학을 처음 체계적으로 배우는 학습자",
    prerequisites: "없음 · 18.01SC 단변수 미적분 병행",
    materials: ["온라인 교재", "읽기 자료", "문제 세트", "풀이 자료"],
    resources: [
      {
        id: "mit-8-01sc-textbook",
        title: "온라인 교재",
        officialUrl:
          "https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/pages/online-textbook/",
        resourceType: "online_textbook",
        scope: "course",
        fileType: "PDF",
        availability: "available",
      },
      {
        id: "mit-8-01sc-readings",
        title: "주차별 읽기 자료",
        officialUrl:
          "https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/pages/readings/",
        resourceType: "readings",
        scope: "course",
        fileType: "웹 · PDF",
        availability: "available",
      },
      {
        id: "mit-8-01sc-assignments",
        title: "문제 세트와 풀이",
        officialUrl:
          "https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/pages/assignments/",
        resourceType: "assignments",
        scope: "course",
        fileType: "PDF",
        availability: "available",
      },
    ],
    learningOutcomes: [
      "운동을 위치·속도·가속도로 설명합니다.",
      "뉴턴 법칙을 실제 역학 문제에 적용합니다.",
      "에너지와 운동량 보존을 활용해 문제를 풉니다.",
    ],
    syllabus: [
      lesson(
        "week-1",
        "Week 1",
        "Kinematics",
        "주차",
        youtube(
          "i4u7SZjoAs4",
          "https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/pages/week-1-kinematics/week-1-introduction/",
        ),
      ),
      lesson(
        "week-2",
        "Week 2",
        "Newton's Laws",
        "주차",
        youtube(
          "yLb_a1EE888",
          "https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/pages/week-2-newtons-laws/week-2-introduction/",
        ),
      ),
      lesson(
        "week-3",
        "Week 3",
        "Circular Motion",
        "주차",
        youtube(
          "dlJtUvRaGdE",
          "https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/pages/week-3-circular-motion/week-3-introduction/",
        ),
      ),
      lesson(
        "week-4",
        "Week 4",
        "Drag Forces, Constraints and Continuous Systems",
        "주차",
        youtube(
          "0mGd0JUmgm8",
          "https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/pages/week-4-drag-forces-constraints-and-continuous-systems/week-4-introduction/",
        ),
      ),
      lesson(
        "week-5",
        "Week 5",
        "Momentum and Impulse",
        "주차",
        video(
          "https://archive.org/download/MIT8.01F16/MIT8_01F16_W05Intro_360p.mp4",
          "https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/pages/week-5-momentum-and-impulse/week-5-introduction/",
          "MIT OpenCourseWare archive",
        ),
      ),
      lesson(
        "week-6",
        "Week 6",
        "Continuous Mass Transfer",
        "주차",
        video(
          "https://archive.org/download/MIT8.01F16/MIT8_01F16_W06Intro_360p.mp4",
          "https://ocw.mit.edu/courses/8-01sc-classical-mechanics-fall-2016/pages/week-6-continuous-mass-transfer/week-6-introduction/",
          "MIT OpenCourseWare archive",
        ),
      ),
    ],
    lastVerified: "2026-07-31",
    playbackCapability: "embedded",
  },
  {
    id: "mit-6-006",
    eyebrow: "논리적으로 생각하는 법",
    headline: "Introduction to Algorithms",
    title: "Introduction to Algorithms",
    courseCode: "6.006",
    university: "MIT",
    source: "MIT OpenCourseWare",
    sourceUrl:
      "https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-fall-2011/",
    subject: "컴퓨터과학",
    catalogFormat: "course",
    academicStage: "undergraduate",
    normalizedLevel: "intermediate",
    completenessStatus: "complete",
    level: "학부 중급",
    lessons: 24,
    duration: "강의 · 문제 풀이",
    totalDuration: "총 길이 집계 중",
    image: "/images/algorithms-course.png",
    imagePosition: "center",
    thumbnail: youtubeThumbnail("HtSuA80QTyo", "MIT OpenCourseWare"),
    shortDescription:
      "자료구조부터 그래프 알고리즘까지, 컴퓨터과학의 핵심 사고법을 체계적으로 익힙니다.",
    description:
      "알고리즘 설계와 분석의 핵심을 다루는 MIT 공식 공개강의입니다. 강의와 과제, 시험 자료를 함께 제공합니다.",
    badge: "추천 입문 경로",
    instructors: ["Erik Demaine", "Srini Devadas"],
    edition: "Fall 2011",
    completeness: "24개 강의 · 전체 학기",
    audience: "자료구조와 알고리즘을 대학 수준으로 배우려는 학습자",
    prerequisites: "Python·이산수학 필요 (6.01·6.042J 또는 동등 지식)",
    materials: ["강의 노트", "읽기 자료", "과제", "시험"],
    resources: [
      {
        id: "mit-6-006-lecture-notes",
        title: "강의 노트",
        officialUrl:
          "https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-fall-2011/pages/lecture-notes/",
        resourceType: "lecture_notes",
        scope: "course",
        fileType: "PDF · ZIP",
        availability: "available",
      },
      {
        id: "mit-6-006-readings",
        title: "읽기 자료",
        officialUrl:
          "https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-fall-2011/pages/readings/",
        resourceType: "readings",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
      {
        id: "mit-6-006-assignments",
        title: "과제와 풀이",
        officialUrl:
          "https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-fall-2011/pages/assignments/",
        resourceType: "assignments",
        scope: "course",
        fileType: "PDF · ZIP",
        availability: "available",
      },
      {
        id: "mit-6-006-exams",
        title: "시험과 해설",
        officialUrl:
          "https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-fall-2011/pages/exams/",
        resourceType: "exams",
        scope: "course",
        fileType: "PDF",
        availability: "available",
      },
    ],
    learningOutcomes: [
      "알고리즘의 시간·공간 복잡도를 분석합니다.",
      "문제에 적합한 자료구조를 선택합니다.",
      "그래프와 동적 계획법 문제를 단계적으로 해결합니다.",
    ],
    syllabus: [
      lesson(
        "lecture-1",
        "Lecture 1",
        "Algorithmic Thinking, Peak Finding",
        "강의",
        youtube(
          "HtSuA80QTyo",
          "https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-fall-2011/resources/lecture-1-algorithmic-thinking-peak-finding/",
        ),
      ),
      lesson(
        "lecture-2",
        "Lecture 2",
        "Models of Computation, Document Distance",
        "강의",
        youtube(
          "Zc54gFhdpLA",
          "https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-fall-2011/resources/lecture-2-models-of-computation-document-distance/",
        ),
      ),
      lesson(
        "lecture-3",
        "Lecture 3",
        "Insertion Sort, Merge Sort",
        "강의",
        youtube(
          "Kg4bqzAqRBM",
          "https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-fall-2011/resources/lecture-3-insertion-sort-merge-sort/",
        ),
      ),
      lesson(
        "lecture-4",
        "Lecture 4",
        "Heaps and Heap Sort",
        "강의",
        youtube(
          "B7hVxCmfPtM",
          "https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-fall-2011/resources/lecture-4-heaps-and-heap-sort/",
        ),
      ),
      lesson(
        "lecture-5",
        "Lecture 5",
        "Binary Search Trees, BST Sort",
        "강의",
        youtube(
          "9Jry5-82I68",
          "https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-fall-2011/resources/lecture-5-binary-search-trees-bst-sort/",
        ),
      ),
      lesson(
        "lecture-6",
        "Lecture 6",
        "AVL Trees, AVL Sort",
        "강의",
        youtube(
          "FNeL18KsWPc",
          "https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-fall-2011/resources/lecture-6-avl-trees-avl-sort/",
        ),
      ),
    ],
    lastVerified: "2026-07-31",
    playbackCapability: "embedded",
  },
  {
    id: "yale-psyc-110",
    eyebrow: "인간을 이해하는 첫 강의",
    headline: "Introduction to Psychology",
    title: "Introduction to Psychology",
    courseCode: "PSYC 110",
    university: "Yale",
    source: "Open Yale Courses",
    sourceUrl: "https://oyc.yale.edu/introduction-psychology/psyc-110",
    subject: "심리학",
    catalogFormat: "course",
    academicStage: "undergraduate",
    normalizedLevel: "introductory",
    completenessStatus: "partial",
    level: "학부 기초",
    lessons: 20,
    duration: "학기 전체 강의",
    totalDuration: "총 길이 집계 중",
    image: "/images/psychology-course.png",
    imagePosition: "center",
    thumbnail: youtubeThumbnail("P3FKHH2RzjI", "YaleCourses"),
    shortDescription:
      "지각, 기억, 감정, 사회적 행동을 연결하며 현대 심리학의 큰 지도를 그립니다.",
    description:
      "Yale이 공식 공개한 심리학 개론의 전체 학기 강의입니다. 인간의 마음을 주요 이론과 실험을 통해 살펴봅니다.",
    badge: "에디터 추천",
    instructors: ["Paul Bloom"],
    edition: "Spring 2007",
    completeness: "20개 정규 강의 · 게스트 세션 일부 미제공",
    audience: "심리학을 처음 접하거나 인간 행동의 기초를 이해하려는 학습자",
    prerequisites: "선수 지식 없음",
    materials: ["강의 영상", "오디오", "자막", "시험 자료"],
    resources: [
      {
        id: "yale-psyc-110-midterm",
        title: "중간시험",
        officialUrl: "https://oyc.yale.edu/psychology/psyc-110/exam-1",
        resourceType: "exams",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
      {
        id: "yale-psyc-110-final",
        title: "기말시험",
        officialUrl: "https://oyc.yale.edu/psychology/psyc-110/exam-2",
        resourceType: "exams",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
    ],
    learningOutcomes: [
      "심리학의 주요 연구 분야와 방법을 구분합니다.",
      "인지·발달·사회심리 관점으로 행동을 해석합니다.",
      "고전적 이론과 현대 연구의 차이를 설명합니다.",
    ],
    syllabus: [
      lesson(
        "lecture-1",
        "Lecture 1",
        "Introduction",
        "강의",
        youtube(
          "P3FKHH2RzjI",
          "https://oyc.yale.edu/psychology/psyc-110/lecture-1",
        ),
      ),
      lesson(
        "lecture-2",
        "Lecture 2",
        "Foundations: This Is Your Brain",
        "강의",
        youtube(
          "vg01Q1BI4WM",
          "https://oyc.yale.edu/psychology/psyc-110/lecture-2",
        ),
      ),
      lesson(
        "lecture-3",
        "Lecture 3",
        "Foundations: Freud",
        "강의",
        youtube(
          "7emS3ye3cVU",
          "https://oyc.yale.edu/psychology/psyc-110/lecture-3",
        ),
      ),
      lesson(
        "lecture-4",
        "Lecture 4",
        "Foundations: Skinner",
        "강의",
        youtube(
          "rCKK6r15fro",
          "https://oyc.yale.edu/psychology/psyc-110/lecture-4",
        ),
      ),
      lesson(
        "lecture-5",
        "Lecture 5",
        "What Is It Like to Be a Baby?",
        "강의",
        youtube(
          "eznq75eBy2o",
          "https://oyc.yale.edu/psychology/psyc-110/lecture-5",
        ),
      ),
      lesson(
        "lecture-6",
        "Lecture 6",
        "How Do We Communicate?",
        "강의",
        youtube(
          "Uf9tlbMckS0",
          "https://oyc.yale.edu/psychology/psyc-110/lecture-6",
        ),
      ),
    ],
    lastVerified: "2026-07-31",
    playbackCapability: "embedded",
  },
  {
    id: "oxford-general-philosophy",
    eyebrow: "오래된 질문을 새롭게 보는 법",
    headline: "General Philosophy",
    title: "General Philosophy",
    courseCode: "General Philosophy 2018",
    university: "Oxford",
    source: "University of Oxford Podcasts",
    sourceUrl:
      "https://podcasts.ox.ac.uk/index.php/series/general-philosophy-2018",
    subject: "철학",
    catalogFormat: "lecture_series",
    // Oxford identifies this edition as first-year undergraduate teaching.
    lectureSeriesContext: "academic-course",
    academicStage: "undergraduate",
    normalizedLevel: "introductory",
    completenessStatus: "complete",
    level: "학부 기초",
    lessons: 8,
    duration: "학부 강의 시리즈",
    totalDuration: "8개 강의",
    image: "/images/philosophy-course.png",
    imagePosition: "center",
    thumbnail: {
      kind: "editorial",
      url: "/images/philosophy-course.png",
      attribution: "Openbound editorial artwork",
      providerLabel: "Openbound",
    },
    shortDescription:
      "지식, 마음, 자유의지에 관한 핵심 논점을 명료한 강의 시리즈로 살펴봅니다.",
    description:
      "Oxford가 공식 공개한 8부작 철학 입문 강의입니다. 원본의 강의 자료 두 건도 함께 안내합니다.",
    badge: "학부 강의 시리즈",
    instructors: ["Peter Millican"],
    edition: "Michaelmas 2018",
    completeness: "8개 강의 · 문서 자료 2건",
    audience: "철학의 중심 질문과 논증 방식을 처음 익히는 학습자",
    // The 2018 series names its first-year audience, but specifies no
    // prerequisite. This is not a guarantee that none is needed.
    prerequisites: "공식 소개에 별도 명시 없음",
    materials: ["오디오·영상", "강의 핸드아웃", "슬라이드"],
    resources: [
      {
        id: "oxford-general-philosophy-handouts",
        title: "강의 핸드아웃",
        officialUrl:
          "https://podcasts.ox.ac.uk/general-philosophy-2018-handouts",
        resourceType: "lecture_notes",
        scope: "course",
        fileType: "PDF",
        availability: "available",
      },
      {
        id: "oxford-general-philosophy-slides",
        title: "강의 슬라이드",
        officialUrl:
          "https://podcasts.ox.ac.uk/general-philosophy-2018-slides",
        resourceType: "slides",
        scope: "course",
        fileType: "PDF",
        availability: "available",
      },
      {
        id: "oxford-general-philosophy-video-licence",
        title: "Peter Millican · 영상 이용 조건 (CC BY-NC-SA 2.0 UK)",
        officialUrl: "https://creativecommons.org/licenses/by-nc-sa/2.0/uk/",
        resourceType: "media_licence",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
    ],
    learningOutcomes: [
      "철학적 주장을 전제와 결론으로 분석합니다.",
      "지식·마음·자유의지 논쟁의 핵심 입장을 비교합니다.",
      "반례와 사고 실험을 사용해 주장을 평가합니다.",
    ],
    syllabus: [
      lesson(
        "lecture-1",
        "Lecture 1",
        "Historical Introduction",
        "강의",
        video(
          "https://media.podcasts.ox.ac.uk/philfac/2018_millican_genphil/GenPhil_2018_MT_1.mp4",
          "https://podcasts.ox.ac.uk/genphil-20181-historical-introduction",
          "University of Oxford Podcasts",
        ),
      ),
      lesson(
        "lecture-2",
        "Lecture 2",
        "Matter, Mind, and Humanity",
        "강의",
        video(
          "https://media.podcasts.ox.ac.uk/philfac/2018_millican_genphil/GenPhil_2018_MT_2.mp4",
          "https://podcasts.ox.ac.uk/genphil-20182-matter-mind-and-humanity",
          "University of Oxford Podcasts",
        ),
      ),
      lesson(
        "lecture-3",
        "Lecture 3",
        "Scepticism and Induction",
        "강의",
        video(
          "https://media.podcasts.ox.ac.uk/philfac/2018_millican_genphil/GenPhil_2018_MT_3.mp4",
          "https://podcasts.ox.ac.uk/genphil-20183-scepticism-and-induction",
          "University of Oxford Podcasts",
        ),
      ),
      lesson(
        "lecture-4",
        "Lecture 4",
        "Facing Up to Scepticism",
        "강의",
        video(
          "https://media.podcasts.ox.ac.uk/philfac/2018_millican_genphil/GenPhil_2018_MT_4.mp4",
          "https://podcasts.ox.ac.uk/genphil-20184-facing-scepticism",
          "University of Oxford Podcasts",
        ),
      ),
      lesson(
        "lecture-5",
        "Lecture 5",
        "The Mind, and Personal Identity",
        "강의",
        video(
          "https://media.podcasts.ox.ac.uk/philfac/2018_millican_genphil/GenPhil_2018_MT_5.mp4",
          "https://podcasts.ox.ac.uk/genphil-20185-mind-and-personal-identity",
          "University of Oxford Podcasts",
        ),
      ),
      lesson(
        "lecture-6",
        "Lecture 6",
        "Identity, Self-Interest, Free Will",
        "강의",
        video(
          "https://media.podcasts.ox.ac.uk/philfac/2018_millican_genphil/GenPhil_2018_MT_6.mp4",
          "https://podcasts.ox.ac.uk/genphil-20186-identity-self-interest-free-will",
          "University of Oxford Podcasts",
        ),
      ),
      {
        ...lesson(
          "lecture-7",
          "Lecture 7",
          "Free Will and Responsibility",
          "강의",
          video(
            "https://media.podcasts.ox.ac.uk/philfac/2018_millican_genphil/GenPhil_2018_MT_7.mp4",
            "https://podcasts.ox.ac.uk/genphil-20187-free-will-and-responsibility",
            "University of Oxford Podcasts",
            "2026-11-28",
          ),
        ),
        duration: "52:16",
      },
      {
        ...lesson(
          "lecture-8",
          "Lecture 8",
          "God and Morality",
          "강의",
          video(
            "https://media.podcasts.ox.ac.uk/philfac/2018_millican_genphil/GenPhil_2018_MT_8.mp4",
            "https://podcasts.ox.ac.uk/genphil-20188-god-and-morality",
            "University of Oxford Podcasts",
            "2026-11-28",
          ),
        ),
        duration: "53:30",
      },
    ],
    lastVerified: "2026-07-31",
    playbackCapability: "embedded",
  },
];

const otherCourseEntries: Course[] = [
  {
    id: "mit-18-06",
    title: "Linear Algebra",
    courseCode: "18.06",
    university: "MIT",
    source: "MIT OpenCourseWare",
    sourceUrl:
      "https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/",
    subject: "수학",
    catalogFormat: "course",
    academicStage: "undergraduate",
    normalizedLevel: "introductory",
    completenessStatus: "complete",
    level: "학부 기초",
    lessons: 35,
    duration: "학기 전체 강의",
    totalDuration: "35개 공식 영상",
    image: "/images/algorithms-course.png",
    imagePosition: "48% center",
    thumbnail: youtubeThumbnail("J7DzL2_Na80", "MIT OpenCourseWare"),
    description:
      "Gilbert Strang 교수의 대표적인 선형대수학 전체 강의입니다. 공식 강의 페이지의 자료와 순서를 따릅니다.",
    badge: "오랫동안 사랑받은 강의",
    instructors: ["Gilbert Strang"],
    edition: "Spring 2010 · video recorded Fall 1999",
    completeness: "35개 공식 영상 · 전체 학기",
    audience: "공학·과학·데이터 분야를 위한 선형대수 기초가 필요한 학습자",
    prerequisites: "", // Source-reviewed wording is resolved for this edition in course-study-facts.
    materials: ["강의 영상", "강의 노트", "문제 세트", "시험"],
    resources: [
      {
        id: "mit-18-06-readings",
        title: "읽기 자료",
        officialUrl:
          "https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/pages/readings/",
        resourceType: "readings",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
      {
        id: "mit-18-06-assignments",
        title: "문제 세트와 풀이",
        officialUrl:
          "https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/pages/assignments/",
        resourceType: "assignments",
        scope: "course",
        fileType: "PDF",
        availability: "available",
      },
      {
        id: "mit-18-06-exams",
        title: "시험과 해설",
        officialUrl:
          "https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/pages/exams/",
        resourceType: "exams",
        scope: "course",
        fileType: "PDF",
        availability: "available",
      },
      {
        id: "mit-18-06-study-materials",
        title: "학습 보조 자료",
        officialUrl:
          "https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/pages/study-materials/",
        resourceType: "study_materials",
        scope: "course",
        fileType: "웹 · PDF",
        availability: "available",
      },
    ],
    learningOutcomes: [
      "연립방정식을 행렬과 소거법으로 풉니다.",
      "벡터공간·기저·직교성을 기하학적으로 설명합니다.",
      "고유값과 특이값 분해의 역할을 이해합니다.",
    ],
    syllabus: [
      lesson(
        "lecture-1",
        "Lecture 1",
        "The Geometry of Linear Equations",
        "강의",
        youtube(
          "J7DzL2_Na80",
          "https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/resources/lecture-1-the-geometry-of-linear-equations/",
        ),
      ),
      lesson(
        "lecture-2",
        "Lecture 2",
        "Elimination with Matrices",
        "강의",
        youtube(
          "QVKj3LADCnA",
          "https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/resources/lecture-2-elimination-with-matrices/",
        ),
      ),
      lesson(
        "lecture-3",
        "Lecture 3",
        "Multiplication and Inverse Matrices",
        "강의",
        youtube(
          "FX4C-JpTFgY",
          "https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/resources/lecture-3-multiplication-and-inverse-matrices/",
        ),
      ),
      lesson(
        "lecture-4",
        "Lecture 4",
        "Factorization into A = LU",
        "강의",
        youtube(
          "MsIvs_6vC38",
          "https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/resources/lecture-4-factorization-into-a-lu/",
        ),
      ),
      lesson(
        "lecture-5",
        "Lecture 5",
        "Transposes, Permutations, Spaces Rⁿ",
        "강의",
        youtube(
          "JibVXBElKL0",
          "https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/resources/lecture-5-transposes-permutations-spaces-r-n/",
        ),
      ),
      lesson(
        "lecture-6",
        "Lecture 6",
        "Column Space and Nullspace",
        "강의",
        youtube(
          "8o5Cmfpeo6g",
          "https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/resources/lecture-6-column-space-and-nullspace/",
        ),
      ),
    ],
    lastVerified: "2026-07-31",
    playbackCapability: "embedded",
  },
  {
    id: "yale-econ-252",
    title: "Financial Markets",
    courseCode: "ECON 252",
    university: "Yale",
    source: "Open Yale Courses",
    sourceUrl: "https://oyc.yale.edu/economics/econ-252",
    subject: "경제학",
    catalogFormat: "course",
    academicStage: "undergraduate",
    normalizedLevel: "intermediate",
    completenessStatus: "complete",
    level: "학부 중급",
    lessons: 23,
    duration: "학기 전체 강의",
    totalDuration: "23개 강의",
    image: "/images/philosophy-course.png",
    imagePosition: "center",
    thumbnail: youtubeThumbnail("WQui_3Hpmmc", "YaleCourses"),
    description:
      "금융 제도와 위험 관리의 원리를 탐구하는 Yale 공식 공개강의입니다.",
    instructors: ["Robert J. Shiller"],
    edition: "Spring 2011",
    completeness: "23개 강의 · 전체 학기",
    audience: "금융시장과 위험관리의 구조를 이론과 실제로 이해하려는 학습자",
    prerequisites: "", // Source-reviewed wording is resolved for this edition in course-study-facts.
    materials: ["강의 영상", "읽기 자료", "강의 노트", "시험"],
    resources: [
      {
        id: "yale-econ-252-midterm-1",
        title: "중간시험 1",
        officialUrl: "https://oyc.yale.edu/economics/econ-252-11/exam-1",
        resourceType: "exams",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
      {
        id: "yale-econ-252-midterm-2",
        title: "중간시험 2",
        officialUrl: "https://oyc.yale.edu/economics/econ-252-11/exam-2",
        resourceType: "exams",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
      {
        id: "yale-econ-252-final",
        title: "기말시험",
        officialUrl: "https://oyc.yale.edu/economics/econ-252-11/exam-3",
        resourceType: "exams",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
    ],
    learningOutcomes: [
      "금융시장의 주요 제도와 참여자를 설명합니다.",
      "위험 분산과 보험의 경제적 역할을 이해합니다.",
      "시장 효율성과 변동성에 관한 관점을 비교합니다.",
    ],
    syllabus: [
      lesson(
        "lecture-1",
        "Lecture 1",
        "Introduction and What this Course Will Do for You",
        "강의",
        youtube(
          "WQui_3Hpmmc",
          "https://oyc.yale.edu/economics/econ-252-11/lecture-1",
        ),
      ),
      lesson(
        "lecture-2",
        "Lecture 2",
        "Risk and Financial Crises",
        "강의",
        youtube(
          "QbosMr2JVrc",
          "https://oyc.yale.edu/economics/econ-252-11/lecture-2",
        ),
      ),
      lesson(
        "lecture-3",
        "Lecture 3",
        "Technology and Invention in Finance",
        "강의",
        youtube(
          "Iij2mpilSJo",
          "https://oyc.yale.edu/economics/econ-252-11/lecture-3",
        ),
      ),
      lesson(
        "lecture-4",
        "Lecture 4",
        "Portfolio Diversification",
        "강의",
        youtube(
          "_B_24GUWdSM",
          "https://oyc.yale.edu/economics/econ-252-11/lecture-4",
        ),
      ),
      lesson(
        "lecture-5",
        "Lecture 5",
        "Insurance and Risk Management",
        "강의",
        youtube(
          "qfK9rCDCicE",
          "https://oyc.yale.edu/economics/econ-252-11/lecture-5",
        ),
      ),
      lesson(
        "lecture-6",
        "Lecture 6",
        "Guest Speaker: David Swensen",
        "강의",
        youtube(
          "wRdx7kVNQ_E",
          "https://oyc.yale.edu/economics/econ-252-11/lecture-6",
        ),
      ),
    ],
    lastVerified: "2026-07-31",
    playbackCapability: "embedded",
  },
  {
    id: "stanford-cs229",
    title: "Machine Learning",
    courseCode: "CS229",
    university: "Stanford",
    source: "Stanford Engineering Everywhere",
    sourceUrl: "https://see.stanford.edu/Course/CS229",
    subject: "컴퓨터과학",
    catalogFormat: "course",
    academicStage: "graduate",
    normalizedLevel: "advanced",
    completenessStatus: "complete",
    level: "대학원",
    lessons: 20,
    duration: "강의 시리즈",
    totalDuration: "20개 세션",
    image: "/images/psychology-course.png",
    imagePosition: "center",
    thumbnail: youtubeThumbnail("UzxYlbK2c7E", "Stanford"),
    description:
      "머신러닝의 수학적 기초와 주요 모델을 다루는 Stanford Engineering Everywhere 공식 강의입니다.",
    badge: "대학원 강의",
    instructors: ["Andrew Ng"],
    edition: "Edition date not listed",
    completeness: "20개 세션 · 레거시 전체 강의",
    audience: "머신러닝을 수학적으로 깊게 이해하려는 고급 학습자",
    prerequisites: "", // Source-reviewed wording is resolved for this edition in course-study-facts.
    materials: ["강의 영상", "강의 노트", "자막", "과제"],
    resources: [
      {
        id: "stanford-cs229-handouts",
        title: "강의 노트 1 · 지도학습",
        officialUrl:
          "https://see.stanford.edu/materials/aimlcs229/cs229-notes1.pdf",
        resourceType: "lecture_notes",
        scope: "course",
        fileType: "PDF",
        availability: "available",
      },
      {
        id: "stanford-cs229-assignments",
        title: "문제 세트 1",
        officialUrl:
          "https://see.stanford.edu/materials/aimlcs229/problemset1.pdf",
        resourceType: "assignments",
        scope: "course",
        fileType: "PDF",
        availability: "available",
      },
    ],
    learningOutcomes: [
      "지도·비지도 학습의 핵심 모델을 유도합니다.",
      "학습 알고리즘의 가정과 오류를 분석합니다.",
      "문제 특성에 맞는 모델과 평가법을 선택합니다.",
    ],
    syllabus: [
      lesson(
        "lecture-1",
        "Lecture 1",
        "Introduction and Course Overview",
        "강의",
        youtube("UzxYlbK2c7E", "https://see.stanford.edu/Course/CS229/47"),
      ),
      lesson(
        "lecture-2",
        "Lecture 2",
        "Linear Regression and Gradient Descent",
        "강의",
        youtube("5u4G23_OohI", "https://see.stanford.edu/Course/CS229/54"),
      ),
      lesson(
        "lecture-3",
        "Lecture 3",
        "Locally Weighted and Logistic Regression",
        "강의",
        youtube("HZ4cvaztQEs", "https://see.stanford.edu/Course/CS229/42"),
      ),
      lesson(
        "lecture-4",
        "Lecture 4",
        "Newton's Method",
        "강의",
        youtube("nLKOQfKLUks", "https://see.stanford.edu/Course/CS229/49"),
      ),
      lesson(
        "lecture-5",
        "Lecture 5",
        "Generative Learning Algorithms",
        "강의",
        youtube("qRJ3GKMOFrE", "https://see.stanford.edu/Course/CS229/50"),
      ),
      lesson(
        "lecture-6",
        "Lecture 6",
        "Multinomial Event Model",
        "강의",
        youtube("qyyJKd-zXRE", "https://see.stanford.edu/Course/CS229/44"),
      ),
    ],
    lastVerified: "2026-07-31",
    playbackCapability: "embedded",
  },
  {
    id: "mit-14-310x",
    title: "Data Analysis for Social Scientists",
    courseCode: "14.310x",
    university: "MIT",
    source: "MIT OpenCourseWare",
    sourceUrl:
      "https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/",
    subject: "경제학",
    catalogFormat: "course",
    academicStage: "graduate",
    normalizedLevel: "advanced",
    completenessStatus: "complete",
    level: "대학원",
    lessons: 23,
    duration: "학기 전체 강의",
    totalDuration: "23개 공식 영상",
    image: "https://i.ytimg.com/vi/YzdxbWqtiYg/maxresdefault.jpg",
    imagePosition: "center",
    thumbnail: youtubeThumbnail("YzdxbWqtiYg", "MIT OpenCourseWare"),
    description:
      "확률과 통계에서 회귀, 인과추론, 실험 설계와 데이터 시각화까지 실제 사회과학 문제로 배우는 MIT 공식 대학원 공개강의입니다.",
    badge: "대학원 · 전체 강의",
    instructors: ["Esther Duflo", "Sara Ellison"],
    edition: "Spring 2023",
    completeness: "23개 공식 영상 · 전체 강의",
    audience:
      "정책·경제·사회과학 데이터를 근거 있게 분석하려는 대학원 수준 학습자",
    prerequisites: "기초 대수학과 미적분학 권장",
    materials: ["강의 영상", "강의 노트", "팟캐스트", "문제 세트"],
    resources: [
      {
        id: "mit-14-310x-videos",
        title: "전체 강의 영상",
        officialUrl:
          "https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/video_galleries/lecture-videos/",
        resourceType: "lecture_videos",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
      {
        id: "mit-14-310x-week-1",
        title: "주차별 강의 노트와 문제",
        officialUrl:
          "https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/pages/week-1/",
        resourceType: "course_materials",
        scope: "course",
        fileType: "웹 · PDF",
        availability: "available",
      },
      {
        id: "mit-14-310x-review",
        title: "종합 복습 문제",
        officialUrl:
          "https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/pages/comprehensive-review/",
        resourceType: "review",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
    ],
    learningOutcomes: [
      "확률분포와 표본 통계의 핵심 개념을 실제 데이터에 적용합니다.",
      "회귀와 인과추론의 가정과 한계를 구분합니다.",
      "실험을 설계하고 분석 결과를 명료하게 시각화합니다.",
    ],
    syllabus: [
      lesson(
        "lecture-1",
        "Lecture 1",
        "Introduction to 14.310x Data Analysis for Social Scientists",
        "강의",
        youtube(
          "YzdxbWqtiYg",
          "https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/resources/14310x-lecture-1_mp4/",
        ),
      ),
      lesson(
        "lecture-2",
        "Lecture 2",
        "Fundamentals of Probability",
        "강의",
        youtube(
          "ZyDktXm6v-s",
          "https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/resources/14310x-lecture-2_mp4/",
        ),
      ),
      lesson(
        "lecture-3",
        "Lecture 3",
        "Random Variables, Distributions, and Joint Distributions",
        "강의",
        youtube(
          "QuWEUrIzZNs",
          "https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/resources/14310x-lecture-3_mp4/",
        ),
      ),
      lesson(
        "lecture-4",
        "Lecture 4",
        "Gathering and Collecting Data",
        "강의",
        youtube(
          "msAXs6o-9Ko",
          "https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/resources/14310x-lecture-4_mp4/",
        ),
      ),
      lesson(
        "lecture-5",
        "Lecture 5",
        "Summarizing and Describing Data",
        "강의",
        youtube(
          "yiQTHtvszJ8",
          "https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/resources/14310x-lecture-5_mp4/",
        ),
      ),
      lesson(
        "lecture-6",
        "Lecture 6",
        "Joint, Marginal, and Conditional Distributions",
        "강의",
        youtube(
          "EqqUfIQ8948",
          "https://ocw.mit.edu/courses/14-310x-data-analysis-for-social-scientists-spring-2023/resources/14310x-lecture-6_mp4/",
        ),
      ),
    ],
    lastVerified: "2026-08-22",
    playbackCapability: "embedded",
  },
  {
    id: "mit-6-s897",
    title: "Machine Learning for Healthcare",
    courseCode: "6.S897",
    university: "MIT",
    source: "MIT OpenCourseWare",
    sourceUrl:
      "https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/",
    subject: "컴퓨터과학",
    catalogFormat: "course",
    academicStage: "graduate",
    normalizedLevel: "advanced",
    completenessStatus: "complete",
    level: "대학원",
    lessons: 25,
    duration: "학기 전체 강의",
    totalDuration: "25개 공식 영상",
    image: "https://i.ytimg.com/vi/vof7x8r_ZUA/maxresdefault.jpg",
    imagePosition: "center",
    thumbnail: youtubeThumbnail("vof7x8r_ZUA", "MIT OpenCourseWare"),
    description:
      "임상 데이터, 위험 예측, 정밀의료, 공정성, 데이터셋 변화와 해석 가능성을 다루는 MIT 공식 대학원 공개강의입니다.",
    badge: "대학원 · 전체 강의",
    instructors: ["Peter Szolovits", "David Sontag"],
    edition: "Spring 2019",
    completeness: "25개 공식 영상 · 전체 강의",
    audience:
      "의료 데이터에 머신러닝을 책임 있게 적용하려는 고급 학습자",
    prerequisites: "학부 수준 머신러닝, 확률, 선형대수",
    materials: ["강의 영상", "강의 노트", "읽기 자료", "프로젝트"],
    resources: [
      {
        id: "mit-6-s897-videos",
        title: "전체 강의 영상",
        officialUrl:
          "https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/resources/lecture-videos/",
        resourceType: "lecture_videos",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
      {
        id: "mit-6-s897-notes",
        title: "강의 노트",
        officialUrl:
          "https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/pages/lecture-notes/",
        resourceType: "lecture_notes",
        scope: "course",
        fileType: "PDF",
        availability: "available",
      },
      {
        id: "mit-6-s897-readings",
        title: "필수·선택 읽기 자료",
        officialUrl:
          "https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/pages/readings/",
        resourceType: "readings",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
      {
        id: "mit-6-s897-projects",
        title: "프로젝트 안내",
        officialUrl:
          "https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/pages/projects/",
        resourceType: "projects",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
    ],
    learningOutcomes: [
      "임상 데이터의 구조와 편향을 파악합니다.",
      "위험 예측과 질병 진행 모델의 평가 방법을 비교합니다.",
      "의료 AI의 공정성, 규제, 강건성과 해석 가능성을 함께 검토합니다.",
    ],
    syllabus: [
      lesson(
        "lecture-1",
        "Lecture 1",
        "What Makes Healthcare Unique?",
        "강의",
        youtube(
          "vof7x8r_ZUA",
          "https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/resources/lecture-1-what-makes-healthcare-unique/",
        ),
      ),
      lesson(
        "lecture-2",
        "Lecture 2",
        "Overview of Clinical Care",
        "강의",
        youtube(
          "DS97JV_o0Fs",
          "https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/resources/lecture-2-overview-of-clinical-care/",
        ),
      ),
      lesson(
        "lecture-3",
        "Lecture 3",
        "Deep Dive Into Clinical Data",
        "강의",
        youtube(
          "0UFwGJe6ubg",
          "https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/resources/lecture-3-deep-dive-into-clinical-data/",
        ),
      ),
      lesson(
        "lecture-4",
        "Lecture 4",
        "Risk Stratification, Part 1",
        "강의",
        youtube(
          "_shuV1tJbTU",
          "https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/resources/lecture-4-risk-stratification-part-1/",
        ),
      ),
      lesson(
        "lecture-5",
        "Lecture 5",
        "Risk Stratification, Part 2",
        "강의",
        youtube(
          "wqI_z1yumzY",
          "https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/resources/lecture-5-risk-stratification-part-2/",
        ),
      ),
      lesson(
        "lecture-6",
        "Lecture 6",
        "Physiological Time-Series",
        "강의",
        youtube(
          "lLhfDSOwWtU",
          "https://ocw.mit.edu/courses/6-s897-machine-learning-for-healthcare-spring-2019/resources/lecture-6-physiological-time-series/",
        ),
      ),
    ],
    lastVerified: "2026-08-22",
    playbackCapability: "embedded",
  },
  {
    id: "mit-8-701",
    title: "Introduction to Nuclear and Particle Physics",
    courseCode: "8.701",
    university: "MIT",
    source: "MIT OpenCourseWare",
    sourceUrl:
      "https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/",
    subject: "물리학",
    catalogFormat: "course",
    academicStage: "graduate",
    normalizedLevel: "advanced",
    completenessStatus: "complete",
    level: "대학원",
    lessons: 67,
    duration: "11개 장으로 구성된 전체 강의",
    totalDuration: "67개 공식 마이크로 강의",
    image: "https://i.ytimg.com/vi/B53W30-GJ10/maxresdefault.jpg",
    imagePosition: "center",
    thumbnail: youtubeThumbnail("B53W30-GJ10", "MIT OpenCourseWare"),
    description:
      "입자와 장, 대칭성, QED·QCD, 약한 상호작용, 힉스·중성미자·핵물리와 검출기를 연결하는 MIT 공식 대학원 공개강의입니다.",
    badge: "대학원 · 전체 강의",
    instructors: ["Markus Klute"],
    edition: "Fall 2020",
    completeness: "67개 공식 영상 · 11개 장",
    audience:
      "현대 핵·입자물리의 이론과 실험 언어를 체계적으로 익히려는 대학원 수준 학습자",
    prerequisites: "양자역학과 특수상대론 기초",
    materials: ["강의 영상", "강의 슬라이드", "문제 세트", "풀이 자료"],
    resources: [
      {
        id: "mit-8-701-videos",
        title: "전체 강의 영상",
        officialUrl:
          "https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/resources/lecture-videos/",
        resourceType: "lecture_videos",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
      {
        id: "mit-8-701-slides",
        title: "장별 강의 슬라이드",
        officialUrl:
          "https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/pages/lecture-slides/",
        resourceType: "slides",
        scope: "course",
        fileType: "PDF",
        availability: "available",
      },
      {
        id: "mit-8-701-assignments",
        title: "문제 세트와 풀이",
        officialUrl:
          "https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/pages/assignments/",
        resourceType: "assignments",
        scope: "course",
        fileType: "PDF",
        availability: "available",
      },
    ],
    learningOutcomes: [
      "표준모형의 입자와 상호작용을 대칭성과 장의 언어로 설명합니다.",
      "파인만 다이어그램과 산란·붕괴의 기본 계산 구조를 이해합니다.",
      "중성미자, 핵구조와 입자 검출의 핵심 실험 원리를 연결합니다.",
    ],
    syllabus: [
      lesson(
        "lecture-0-5",
        "Lecture 0.5",
        "Early History and People in Nuclear and Particle Physics",
        "강의",
        youtube(
          "B53W30-GJ10",
          "https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/resources/lecture-0-4/",
        ),
      ),
      lesson(
        "lecture-0-6",
        "Lecture 0.6",
        "Particles",
        "강의",
        youtube(
          "quSdhgX3NB8",
          "https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/resources/lecture-0-5/",
        ),
      ),
      lesson(
        "lecture-1-1",
        "Lecture 1.1",
        "Quantum Field and Matter",
        "강의",
        youtube(
          "HynldX56FHI",
          "https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/resources/lecture-1-1-quantum-field-and-matter/",
        ),
      ),
      lesson(
        "lecture-1-2",
        "Lecture 1.2",
        "Feynman Diagram",
        "강의",
        youtube(
          "6xzjJ5ncGxY",
          "https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/resources/lecture-1/",
        ),
      ),
      lesson(
        "lecture-1-4",
        "Lecture 1.4",
        "Decays",
        "강의",
        youtube(
          "3GHk5vlb26o",
          "https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/resources/lecture-1-2/",
        ),
      ),
      lesson(
        "lecture-2-1",
        "Lecture 2.1",
        "Symmetries and Noether's Theorem",
        "강의",
        youtube(
          "1jf3xnhKVh4",
          "https://ocw.mit.edu/courses/8-701-introduction-to-nuclear-and-particle-physics-fall-2020/resources/lecture-2/",
        ),
      ),
    ],
    lastVerified: "2026-08-22",
    playbackCapability: "embedded",
  },
  {
    id: "yale-phys-200",
    title: "Fundamentals of Physics I",
    courseCode: "PHYS 200",
    university: "Yale",
    source: "Open Yale Courses",
    sourceUrl: "https://oyc.yale.edu/physics/phys-200",
    subject: "물리학",
    catalogFormat: "course",
    academicStage: "undergraduate",
    normalizedLevel: "introductory",
    completenessStatus: "partial",
    level: "학부 기초",
    // Open Yale Courses, Fall 2006: Lectures 1–24, including 7 (Kepler)
    // and 19 (Waves). Midterm and final are materials, not recordings.
    lessons: 24,
    duration: "학기 전체 강의",
    totalDuration: "공식 녹화 24강",
    image: "/images/mechanics-spotlight.png",
    imagePosition: "center",
    thumbnail: youtubeThumbnail("KOKnWaLiL8w", "YaleCourses"),
    description:
      "역학과 상대론을 연결해 배우는 Yale 공식 물리학 기초 강의입니다. 원본의 강의 번호를 그대로 보존합니다.",
    instructors: ["Ramamurti Shankar"],
    edition: "Fall 2006",
    completeness: "공식 녹화 24강 · 시험 자료 2건 별도",
    audience: "미적분 기반 대학 물리학을 처음 배우는 학습자",
    prerequisites: "물리학과 수학의 기초 지식",
    materials: ["강의 영상", "오디오", "자막", "시험 자료"],
    resources: [
      {
        id: "yale-phys-200-midterm",
        title: "중간시험",
        officialUrl: "https://oyc.yale.edu/physics/phys-200/exam-1",
        resourceType: "exams",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
      {
        id: "yale-phys-200-final",
        title: "기말시험",
        officialUrl: "https://oyc.yale.edu/physics/phys-200/exam-2",
        resourceType: "exams",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
    ],
    learningOutcomes: [
      "뉴턴 역학을 벡터와 미적분으로 표현합니다.",
      "에너지와 운동량 보존을 물리 문제에 적용합니다.",
      "회전 운동과 특수상대론의 기초를 설명합니다.",
    ],
    syllabus: [
      lesson(
        "lecture-1",
        "Lecture 1",
        "Course Introduction and Newtonian Mechanics",
        "강의",
        youtube(
          "KOKnWaLiL8w",
          "https://oyc.yale.edu/physics/phys-200/lecture-1",
        ),
      ),
      lesson(
        "lecture-2",
        "Lecture 2",
        "Vectors in Multiple Dimensions",
        "강의",
        youtube(
          "Hy7ou5R_vjE",
          "https://oyc.yale.edu/physics/phys-200/lecture-2",
        ),
      ),
      lesson(
        "lecture-3",
        "Lecture 3",
        "Newton's Laws of Motion",
        "강의",
        youtube(
          "Ns6GB4Dph9U",
          "https://oyc.yale.edu/physics/phys-200/lecture-3",
        ),
      ),
      lesson(
        "lecture-4",
        "Lecture 4",
        "Newton's Laws (cont.) and Inclined Planes",
        "강의",
        youtube(
          "9vLSx1Iv06U",
          "https://oyc.yale.edu/physics/phys-200/lecture-4",
        ),
      ),
      lesson(
        "lecture-5",
        "Lecture 5",
        "Work-Energy Theorem and Conservation of Energy",
        "강의",
        youtube(
          "NlDReZhKEro",
          "https://oyc.yale.edu/physics/phys-200/lecture-5",
        ),
      ),
      lesson(
        "lecture-6",
        "Lecture 6",
        "Conservation of Energy in Higher Dimensions",
        "강의",
        youtube(
          "R74EhX8O0Nw",
          "https://oyc.yale.edu/physics/phys-200/lecture-6",
        ),
      ),
    ],
    lastVerified: "2026-12-14",
    playbackCapability: "embedded",
  },
  {
    id: "stanford-gsb-leadership-divisive-times-2026",
    title: "Leadership for Society: Leading in Divisive Times",
    courseCode: "Leadership for Society",
    university: "Stanford",
    source: "Stanford Graduate School of Business",
    sourceUrl:
      "https://www.gsb.stanford.edu/experience/learning/leadership/leadership-society-program",
    subject: "경영학",
    catalogFormat: "seminar_series",
    academicStage: "graduate",
    normalizedLevel: "advanced",
    completenessStatus: "complete",
    level: "공개 세미나",
    lessons: 6,
    duration: "6회 세미나 시리즈",
    totalDuration: "약 3시간 26분",
    image: "https://i.ytimg.com/vi/4J79Avr1RqI/maxresdefault.jpg",
    imagePosition: "center",
    thumbnail: youtubeThumbnail(
      "4J79Avr1RqI",
      "Stanford Graduate School of Business",
    ),
    description:
      "Stanford GSB의 Leadership for Society 프로그램이 공개한 2026년 대화 시리즈입니다. 정치적 양극화와 공동체, 외교, 보건, 시민 리더십을 서로 다른 분야의 리더와 함께 탐구합니다.",
    badge: "2026 공개 세미나",
    instructors: ["Brian Lowery", "초청 연사"],
    edition: "2026",
    completeness: "6개 공개 대화 · 전체 시리즈",
    audience:
      "조직과 사회의 갈등을 다루는 리더십, 경영, 정책의 관점을 함께 배우려는 학습자",
    prerequisites: "선수 지식 없음",
    materials: ["세미나 영상", "공식 프로그램 안내", "회차별 소개"],
    resources: [
      {
        id: "stanford-gsb-leadership-program",
        title: "Leadership for Society 프로그램",
        officialUrl:
          "https://www.gsb.stanford.edu/experience/learning/leadership/leadership-society-program",
        resourceType: "official_program",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
      {
        id: "stanford-gsb-leadership-playlist",
        title: "Leading in Divisive Times 공식 재생목록",
        officialUrl:
          "https://www.youtube.com/playlist?list=PLxq_lXOUlvQClSOleoWgOI9CBVwtaO1iw",
        resourceType: "lecture_videos",
        scope: "course",
        fileType: "YouTube",
        availability: "available",
      },
    ],
    learningOutcomes: [
      "양극화가 조직과 공공 의사결정에 미치는 영향을 여러 분야의 사례로 비교합니다.",
      "갈등 상황에서 신뢰와 공동체를 만드는 리더십 접근을 설명합니다.",
      "보건, 외교, 시민사회에서 데이터와 서사가 충돌하는 지점을 비판적으로 살펴봅니다.",
    ],
    syllabus: [
      lesson(
        "session-1",
        "2026-03-25",
        "Depolarization through Courageous Citizenship",
        "특강",
        youtube(
          "4J79Avr1RqI",
          "https://www.youtube.com/watch?v=4J79Avr1RqI",
          "2026-08-28",
        ),
      ),
      lesson(
        "session-2",
        "2026-04-07",
        "Polarized Politics and Global Consequences",
        "특강",
        youtube(
          "ZfV9U_HKSNs",
          "https://www.youtube.com/watch?v=ZfV9U_HKSNs",
          "2026-08-28",
        ),
      ),
      lesson(
        "session-3",
        "2026-05-21",
        "Love Thy Neighbor: Community Building",
        "특강",
        youtube(
          "Z9ifHPA2aaw",
          "https://www.youtube.com/watch?v=Z9ifHPA2aaw",
          "2026-08-28",
        ),
      ),
      lesson(
        "session-4",
        "2026-05-21",
        "Community, Polarization, and Why Nothing Works",
        "특강",
        youtube(
          "PpJ5cF1wfc8",
          "https://www.youtube.com/watch?v=PpJ5cF1wfc8",
          "2026-08-28",
        ),
      ),
      lesson(
        "session-5",
        "2026-06-22",
        "Perception vs. Data: What Consumers Really Think About Gun Policy",
        "특강",
        youtube(
          "0jJZF_-vUNc",
          "https://www.youtube.com/watch?v=0jJZF_-vUNc",
          "2026-08-28",
        ),
      ),
      lesson(
        "session-6",
        "2026-06-25",
        "Polarization in Healthcare",
        "특강",
        youtube(
          "7DxZnJBRASQ",
          "https://www.youtube.com/watch?v=7DxZnJBRASQ",
          "2026-08-28",
        ),
      ),
    ],
    lastVerified: "2026-08-28",
    playbackCapability: "embedded",
  },
  {
    id: "cambridge-sfx-symposium-2025",
    title: "Cambridge Symposium on Foreign Exchange Markets 2025",
    courseCode: "Cambridge SFX 2025",
    university: "Cambridge",
    source: "Cambridge Judge Business School",
    sourceUrl:
      "https://www.jbs.cam.ac.uk/events/symposium-on-foreign-exchange-markets/",
    subject: "경제학",
    catalogFormat: "conference",
    academicStage: "public",
    normalizedLevel: "advanced",
    completenessStatus: "complete",
    level: "공개 연구 심포지엄",
    lessons: 13,
    duration: "13개 연구 발표",
    totalDuration: "약 8시간 38분",
    image: "https://i.ytimg.com/vi/QhDPbpgf-SE/maxresdefault.jpg",
    imagePosition: "center",
    thumbnail: youtubeThumbnail(
      "QhDPbpgf-SE",
      "Cambridge Judge Business School",
    ),
    description:
      "Cambridge Judge Business School이 공개한 외환시장 연구 심포지엄입니다. 환율, 통화 위험, 시장 중개, 달러 조달과 자산가격을 최신 연구 발표로 살펴봅니다.",
    badge: "공식 연구 심포지엄",
    instructors: ["Lucio Sarno", "초청 연구자"],
    edition: "2025",
    completeness: "13개 공개 발표 · 전체 프로그램",
    audience:
      "국제금융, 거시금융과 외환시장 연구를 심화해서 살펴보려는 학습자",
    prerequisites: "경제학과 금융의 기초 개념 권장",
    materials: ["연구 발표 영상", "공식 행사 프로그램", "발표 논문 안내"],
    resources: [
      {
        id: "cambridge-sfx-2025-program",
        title: "Cambridge SFX 2025 공식 프로그램",
        officialUrl:
          "https://www.jbs.cam.ac.uk/events/symposium-on-foreign-exchange-markets/",
        resourceType: "official_program",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
      {
        id: "cambridge-sfx-2025-playlist",
        title: "Cambridge SFX 2025 공식 재생목록",
        officialUrl:
          "https://www.youtube.com/playlist?list=PLfM9jeQoF5E04Nkt48i0lGLYdQBFR-ZiS",
        resourceType: "lecture_videos",
        scope: "course",
        fileType: "YouTube",
        availability: "available",
      },
    ],
    learningOutcomes: [
      "금리평형과 외환시장 중개가 환율 형성에 미치는 영향을 비교합니다.",
      "통화 위험의 헤지와 투기 수요가 신흥시장에 미치는 영향을 설명합니다.",
      "달러 조달, 통화 페그와 국제 자산가격을 최신 실증 연구로 검토합니다.",
    ],
    syllabus: [
      lesson("talk-1", "발표 1", "Exchange Rates: How CIP, UIP & Intermediaries Shape Currency Markets", "특강", youtube("QhDPbpgf-SE", "https://www.youtube.com/watch?v=QhDPbpgf-SE", "2026-08-28")),
      lesson("talk-2", "발표 2", "Understanding CIP Deviations in Emerging Markets", "특강", youtube("cGhvF697wUU", "https://www.youtube.com/watch?v=cGhvF697wUU", "2026-08-28")),
      lesson("talk-3", "발표 3", "How US EM Bond Funds Manage Currency Risk", "특강", youtube("d3KBJHrLdrg", "https://www.youtube.com/watch?v=d3KBJHrLdrg", "2026-08-28")),
      lesson("talk-4", "발표 4", "Hong Kong Dollar Peg: Credibility, Market Risks & Financial Modelling", "특강", youtube("ScMQKBZbLrg", "https://www.youtube.com/watch?v=ScMQKBZbLrg", "2026-08-28")),
      lesson("talk-5", "발표 5", "Understanding China’s Dual Currency System", "특강", youtube("vL9yZ1-i7us", "https://www.youtube.com/watch?v=vL9yZ1-i7us", "2026-08-28")),
      lesson("talk-6", "발표 6", "Beyond Bilateral Flows: Indirect Connections and Exchange Rates", "특강", youtube("UyJ0hUmo5r0", "https://www.youtube.com/watch?v=UyJ0hUmo5r0", "2026-08-28")),
      lesson("talk-7", "발표 7", "US Treasury Convenience Yields and Long-Term Supply", "특강", youtube("A1RqfNVTb-I", "https://www.youtube.com/watch?v=A1RqfNVTb-I", "2026-08-28")),
      lesson("talk-8", "발표 8", "CIP Deviations and FX Funding Frictions", "특강", youtube("qAoWZ3hHeo8", "https://www.youtube.com/watch?v=qAoWZ3hHeo8", "2026-08-28")),
      lesson("talk-9", "발표 9", "The World’s Largest FX Derivatives Market", "특강", youtube("yVyYrGvusgc", "https://www.youtube.com/watch?v=yVyYrGvusgc", "2026-08-28")),
      lesson("talk-10", "발표 10", "Unlocking Currency Option Returns", "특강", youtube("TYRauMMAmPc", "https://www.youtube.com/watch?v=TYRauMMAmPc", "2026-08-28")),
      lesson("talk-11", "발표 11", "How Demand Shocks Ripple Across FX and Asset Markets", "특강", youtube("h2DDQYpRNeE", "https://www.youtube.com/watch?v=h2DDQYpRNeE", "2026-08-28")),
      lesson("talk-12", "발표 12", "Uncovered Interest Parity in High Frequency", "특강", youtube("j6AfRsrgPTY", "https://www.youtube.com/watch?v=j6AfRsrgPTY", "2026-08-28")),
      lesson("talk-13", "발표 13", "Conditional Dollar and Carry Factor Model", "특강", youtube("MJIYKShjfpU", "https://www.youtube.com/watch?v=MJIYKShjfpU", "2026-08-28")),
    ],
    lastVerified: "2026-08-28",
    playbackCapability: "embedded",
  },
  {
    id: "harvard-gsd-public-programs-spring-2026",
    title: "Harvard GSD Public Programs: Spring 2026",
    courseCode: "GSD Public Programs",
    university: "Harvard",
    source: "Harvard Graduate School of Design",
    sourceUrl:
      "https://www.gsd.harvard.edu/2026/01/announcing-the-gsd-spring-2026-public-programs/",
    subject: "건축·디자인",
    catalogFormat: "lecture_series",
    // The official GSD program lists public lectures, conversations and symposia.
    lectureSeriesContext: "public-program",
    academicStage: "public",
    normalizedLevel: "mixed",
    completenessStatus: "representative",
    level: "공개 디자인 강연",
    lessons: 19,
    duration: "19개 강연과 심포지엄",
    totalDuration: "약 30시간 52분",
    image: "https://i.ytimg.com/vi/A8D5hxZ-v3E/maxresdefault.jpg",
    imagePosition: "center",
    thumbnail: youtubeThumbnail(
      "A8D5hxZ-v3E",
      "Harvard Graduate School of Design",
    ),
    description:
      "Harvard GSD의 2026년 봄 공식 재생목록에 공개된 녹화입니다. 건축과 도시, 기후, 공공주택, 디자인 문화와 디지털 인프라를 강연과 대화, 심포지엄으로 탐구합니다.",
    badge: "2026 공개 프로그램",
    instructors: ["Harvard GSD Public Programs", "초청 강연자"],
    edition: "Spring 2026",
    completeness: "공식 재생목록에 공개된 녹화 19편",
    audience:
      "건축, 도시, 조경과 디자인이 사회·기후·기술 문제에 대응하는 방식을 탐구하려는 학습자",
    prerequisites: "선수 지식 없음",
    materials: ["공개 강연 영상", "공식 프로그램 일정", "행사별 소개"],
    resources: [
      {
        id: "harvard-gsd-spring-2026-program",
        title: "Spring 2026 Public Programs 공식 안내",
        officialUrl:
          "https://www.gsd.harvard.edu/2026/01/announcing-the-gsd-spring-2026-public-programs/",
        resourceType: "official_program",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
      {
        id: "harvard-gsd-spring-2026-playlist",
        title: "Public Program Spring 2026 공식 재생목록",
        officialUrl:
          "https://www.youtube.com/playlist?list=PLqxr4aBubkPYhod5DdloP_gTssrCjJ-nR",
        resourceType: "lecture_videos",
        scope: "course",
        fileType: "YouTube",
        availability: "available",
      },
    ],
    learningOutcomes: [
      "건축과 도시 인프라가 기후와 사회적 형평성에 대응하는 방식을 비교합니다.",
      "공공주택, 교통과 공공공간을 디자인·정책 관점에서 함께 분석합니다.",
      "디지털 인프라와 계산 문화가 설계 실무와 환경에 미치는 영향을 비판적으로 검토합니다.",
    ],
    syllabus: [
      lesson("program-1", "2026-02-04", "Mayors Imagining the Just City: Volume 6", "특강", youtube("HPkWCpJP7to", "https://www.youtube.com/watch?v=HPkWCpJP7to", "2026-08-28")),
      lesson("program-2", "2026-02-05/06", "Designers of Mountain and Water: Marisa Chearavanont", "특강", youtube("quqSTUBY4ac", "https://www.youtube.com/watch?v=quqSTUBY4ac", "2026-08-28")),
      lesson("program-3", "2026-02-05/06", "Designers of Mountain and Water: Panel 1", "특강", youtube("OFjbpU3DXDw", "https://www.youtube.com/watch?v=OFjbpU3DXDw", "2026-08-28")),
      lesson("program-4", "2026-02-05/06", "Designers of Mountain and Water: Panel 2", "특강", youtube("FSLvD8JBqI4", "https://www.youtube.com/watch?v=FSLvD8JBqI4", "2026-08-28")),
      lesson("program-5", "2026-02-05/06", "Designers of Mountain and Water: Panel 3", "특강", youtube("qmi2OK-tvMk", "https://www.youtube.com/watch?v=qmi2OK-tvMk", "2026-08-28")),
      lesson("program-6", "2026-02-05/06", "Designers of Mountain and Water: Panel 4", "특강", youtube("m5bOqUpcrPk", "https://www.youtube.com/watch?v=m5bOqUpcrPk", "2026-08-28")),
      lesson("program-7", "2026-02-12", "Permanence and Transformation", "특강", youtube("TRgdc9_GSTk", "https://www.youtube.com/watch?v=TRgdc9_GSTk", "2026-08-28")),
      lesson("program-8", "2026-02-17", "Unreal by Design", "특강", youtube("nIh9bKRl848", "https://www.youtube.com/watch?v=nIh9bKRl848", "2026-08-28")),
      lesson("program-9", "2026-03-04", "Identity Crisis", "특강", youtube("3rT2ed-J6SI", "https://www.youtube.com/watch?v=3rT2ed-J6SI", "2026-08-28")),
      lesson("program-10", "2026-03-05", "The Past, Present, and Future of Public Housing", "특강", youtube("pZiB1CLndNc", "https://www.youtube.com/watch?v=pZiB1CLndNc", "2026-08-28")),
      lesson("program-11", "2026-03-09", "Feral Clouds", "특강", youtube("RI9anDtWq2Q", "https://www.youtube.com/watch?v=RI9anDtWq2Q", "2026-08-28")),
      lesson("program-12", "2026-03-12", "Selected Work", "특강", youtube("iqwdKa_GPow", "https://www.youtube.com/watch?v=iqwdKa_GPow", "2026-08-28")),
      lesson("program-13", "2026-03-26", "A Fresh Start for Our Cities", "특강", youtube("fVUX9lO8A5M", "https://www.youtube.com/watch?v=fVUX9lO8A5M", "2026-08-28")),
      lesson("program-14", "2026-03-31", "Bangkok Bastards", "특강", youtube("41jtnlunObk", "https://www.youtube.com/watch?v=41jtnlunObk", "2026-08-28")),
      lesson("program-15", "2026-04-10", "Living Together by Design: Housing to Connect Generations", "특강", youtube("ncu9U9gb2g4", "https://www.youtube.com/watch?v=ncu9U9gb2g4", "2026-08-28")),
      lesson("program-16", "2026-04-14", "Transportation, Infrastructure, and Race in American Cities", "특강", youtube("JFj2gxa-U2M", "https://www.youtube.com/watch?v=JFj2gxa-U2M", "2026-08-28")),
      lesson("program-17", "2026-04-15", "Against the Environmentalism of the Rich", "특강", youtube("12v0AgMKVt4", "https://www.youtube.com/watch?v=12v0AgMKVt4", "2026-08-28")),
      lesson("program-18", "2026-04-16", "Lifeforms", "특강", youtube("_UkwfR3OAWs", "https://www.youtube.com/watch?v=_UkwfR3OAWs", "2026-08-28")),
      lesson("program-19", "2026-04-21", "Jacques Herzog in Conversation with Grace La", "특강", youtube("A8D5hxZ-v3E", "https://www.youtube.com/watch?v=A8D5hxZ-v3E", "2026-08-28")),
    ],
    lastVerified: "2026-08-28",
    playbackCapability: "embedded",
  },
  {
    id: "berkeley-cultural-analytics-workshop-week-2026",
    title: "Cultural Analytics Workshop Week",
    courseCode: "INFO 230 · Workshop Week",
    university: "UC Berkeley",
    source: "UC Berkeley School of Information",
    sourceUrl:
      "https://www.ischool.berkeley.edu/events/cultural-analytics/workshop-week",
    subject: "데이터과학",
    catalogFormat: "workshop",
    academicStage: "graduate",
    normalizedLevel: "advanced",
    completenessStatus: "complete",
    level: "대학원 워크숍",
    lessons: 7,
    duration: "7개 연구 워크숍",
    totalDuration: "약 6시간 35분",
    image: "https://i.ytimg.com/vi/v4X0x4p59Lw/maxresdefault.jpg",
    imagePosition: "center",
    thumbnail: youtubeThumbnail(
      "v4X0x4p59Lw",
      "UC Berkeley School of Information",
    ),
    description:
      "UC Berkeley School of Information이 공개한 Cultural Analytics Workshop Week입니다. 멀티모달 검색, 공연예술 임베딩, 문화 네트워크와 영상 분석을 데이터과학과 인문학의 접점에서 탐구합니다.",
    badge: "2026 대학원 워크숍",
    instructors: ["Timothy Tangherlini", "Cultural Analytics Group", "초청 연구자"],
    edition: "Spring 2026",
    completeness: "7개 공개 워크숍 · 전체 주간 프로그램",
    audience:
      "데이터과학을 문화, 미디어와 디지털 인문학 연구에 적용하려는 대학원 수준 학습자",
    prerequisites: "기초 데이터 분석과 연구 방법론 권장",
    materials: ["워크숍 영상", "공식 행사 일정", "INFO 230 과목 안내"],
    resources: [
      {
        id: "berkeley-cultural-analytics-workshop-program",
        title: "Cultural Analytics Workshop Week 공식 일정",
        officialUrl:
          "https://www.ischool.berkeley.edu/events/cultural-analytics/workshop-week",
        resourceType: "official_program",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
      {
        id: "berkeley-info-230-course",
        title: "INFO 230 Cultural Analytics 과목 안내",
        officialUrl: "https://www.ischool.berkeley.edu/courses/info/230",
        resourceType: "course_information",
        scope: "course",
        fileType: "웹",
        availability: "available",
      },
      {
        id: "berkeley-cultural-analytics-workshop-playlist",
        title: "Workshop Week 공식 재생목록",
        officialUrl:
          "https://www.youtube.com/playlist?list=PLwfBYctkntMcu_kyz08tZ8Ebw0ZjmtJt2",
        resourceType: "lecture_videos",
        scope: "course",
        fileType: "YouTube",
        availability: "available",
      },
    ],
    learningOutcomes: [
      "문화 자료를 분석하기 위한 멀티모달 표현과 검색 방법을 비교합니다.",
      "영상, 공연예술과 사회적 영향 네트워크를 계산적으로 연구하는 접근을 설명합니다.",
      "데이터 기반 문화 연구에서 해석 가능성, 인터페이스와 윤리적 한계를 검토합니다.",
    ],
    syllabus: [
      lesson("workshop-1", "워크숍 1", "Multimodal Cinemetrics", "특강", youtube("QrLoF3nIg4I", "https://www.youtube.com/watch?v=QrLoF3nIg4I", "2026-08-28")),
      lesson("workshop-2", "워크숍 2", "Computational Approaches to Pacing and Style in Television Comedy", "특강", youtube("o8q-Aiwgta4", "https://www.youtube.com/watch?v=o8q-Aiwgta4", "2026-08-28")),
      lesson("workshop-3", "워크숍 3", "What Dance Scholars Can Learn from Warehouse Surveillance", "특강", youtube("R2-gcIWTFUs", "https://www.youtube.com/watch?v=R2-gcIWTFUs", "2026-08-28")),
      lesson("workshop-4", "워크숍 4", "The Social Foundations of Creative Influence", "특강", youtube("BbNDHgMTYMY", "https://www.youtube.com/watch?v=BbNDHgMTYMY", "2026-08-28")),
      lesson("workshop-5", "워크숍 5", "Gesamtkunstvektoren: Perceptual Embeddings for the Performing Arts", "특강", youtube("qp9qukhX97g", "https://www.youtube.com/watch?v=qp9qukhX97g", "2026-08-28")),
      lesson("workshop-6", "워크숍 6", "Three Obstructions: Multimodal Retrieval", "특강", youtube("Z2gposQa9TM", "https://www.youtube.com/watch?v=Z2gposQa9TM", "2026-08-28")),
      lesson("workshop-7", "워크숍 7", "Graph Cities and Their Applications", "특강", youtube("v4X0x4p59Lw", "https://www.youtube.com/watch?v=v4X0x4p59Lw", "2026-08-28")),
    ],
    lastVerified: "2026-08-28",
    playbackCapability: "embedded",
  },
];

export const subjects: Subject[] = [
  "전체",
  "컴퓨터과학",
  "수학",
  "물리학",
  "심리학",
  "철학",
  "경영학",
  "경제학",
  "건축·디자인",
  "데이터과학",
  "환경·정책",
];

export const universities = [
  {
    shortName: "MIT",
    name: "MIT",
    source: "MIT OpenCourseWare",
    count: "공식 공개강의",
    monogram: "MI",
  },
  {
    shortName: "Yale",
    name: "Yale University",
    source: "Open Yale Courses",
    count: "학기 전체 강의",
    monogram: "YU",
  },
  {
    shortName: "Stanford",
    name: "Stanford University",
    source: "Stanford Engineering Everywhere · Stanford GSB",
    count: "공식 강의와 세미나",
    monogram: "SU",
  },
  {
    shortName: "Oxford",
    name: "University of Oxford",
    source: "Oxford Podcasts",
    count: "강연과 강의 시리즈",
    monogram: "OX",
  },
  {
    shortName: "Harvard",
    name: "Harvard University",
    source: "Harvard Graduate School of Design",
    count: "공개 디자인 강연",
    monogram: "HU",
  },
  {
    shortName: "Cambridge",
    name: "University of Cambridge",
    source: "Cambridge Judge Business School",
    count: "연구 심포지엄",
    monogram: "CU",
  },
  {
    shortName: "UC Berkeley",
    name: "University of California, Berkeley",
    source: "UC Berkeley School of Information",
    count: "대학원 워크숍",
    monogram: "CB",
  },
] satisfies UniversitySummary[];

function withUniversityName<T extends Course>(course: T, names: ReadonlyMap<string, string>): T {
  const name = names.get(course.university);
  return course.universityOfficialName === name ? course : { ...course, universityOfficialName: name };
}

const localUniversityNames = new Map(universities.map(({ shortName, name }) => [shortName, name]));
export const spotlights = spotlightEntries.map((course) => withUniversityName(course, localUniversityNames));
export const courses: Course[] = [
  ...spotlights,
  ...otherCourseEntries.map((course) => withUniversityName(course, localUniversityNames)),
];

const localChangeEvents: CatalogChangeEvent[] = [
  {
    id: "local-berkeley-cultural-analytics-workshop-week-2026",
    courseId: "berkeley-cultural-analytics-workshop-week-2026",
    courseEditionId: null,
    lectureId: null,
    targetLessonId: null,
    eventType: "new_to_openbound",
    title: "Cultural Analytics Workshop Week",
    summary:
      "UC Berkeley School of Information의 2026 대학원 워크숍 7편이 검증되어 추가되었습니다.",
    learnerImpact:
      "멀티모달 문화 분석 워크숍 전체를 Openbound 안에서 순서대로 학습할 수 있습니다.",
    occurredAt: "2026-08-28T04:00:00Z",
    sourcePublishedAt: "2026-04-06T15:52:45Z",
    verifiedAt: "2026-08-28T04:00:00Z",
  },
  {
    id: "local-harvard-gsd-public-programs-spring-2026",
    courseId: "harvard-gsd-public-programs-spring-2026",
    courseEditionId: null,
    lectureId: null,
    targetLessonId: null,
    eventType: "new_to_openbound",
    title: "Harvard GSD Public Programs: Spring 2026",
    summary:
      "Harvard GSD의 2026년 봄 공개 강연과 심포지엄 19편이 검증되어 추가되었습니다.",
    learnerImpact:
      "건축·도시·기후·공공성 주제의 전체 공개 프로그램을 한 컬렉션에서 탐색할 수 있습니다.",
    occurredAt: "2026-08-28T03:00:00Z",
    sourcePublishedAt: "2026-02-09T23:13:21Z",
    verifiedAt: "2026-08-28T03:00:00Z",
  },
  {
    id: "local-cambridge-sfx-symposium-2025",
    courseId: "cambridge-sfx-symposium-2025",
    courseEditionId: null,
    lectureId: null,
    targetLessonId: null,
    eventType: "new_to_openbound",
    title: "Cambridge Symposium on Foreign Exchange Markets 2025",
    summary:
      "Cambridge Judge Business School의 외환시장 연구 발표 13편이 검증되어 추가되었습니다.",
    learnerImpact:
      "자막이 제공되는 심포지엄 발표를 Openbound 내부 플레이어에서 이어서 볼 수 있습니다.",
    occurredAt: "2026-08-28T02:00:00Z",
    sourcePublishedAt: "2025-08-19T00:00:00Z",
    verifiedAt: "2026-08-28T02:00:00Z",
  },
  {
    id: "local-stanford-gsb-leadership-divisive-times-2026",
    courseId: "stanford-gsb-leadership-divisive-times-2026",
    courseEditionId: null,
    lectureId: null,
    targetLessonId: null,
    eventType: "new_to_openbound",
    title: "Leadership for Society: Leading in Divisive Times",
    summary:
      "Stanford GSB의 공식 2026 세미나 시리즈가 Openbound 카탈로그에 검증되어 추가되었습니다.",
    learnerImpact:
      "여섯 개 회차를 Openbound 안에서 순서대로 시청하고 학습 기록을 남길 수 있습니다.",
    occurredAt: "2026-08-28T00:00:00Z",
    sourcePublishedAt: "2026-03-25T18:02:17Z",
    verifiedAt: "2026-08-28T00:00:00Z",
  },
];

// Join at the read boundary so an already-cached catalog uses its own directory,
// not a hardcoded school list or the names of unrelated programs at that school.
export function withCourseUniversityNames(catalog: HomeCatalog): HomeCatalog {
  const names = new Map(catalog.universities.map(({ shortName, name }) => [shortName, name]));
  if (catalog.courses.every((course) => course.universityOfficialName === names.get(course.university))) return catalog;
  const courses = catalog.courses.map((course) => withUniversityName(course, names));
  return { ...catalog, courses };
}

export function getLocalHomeCatalog(): HomeCatalog {
  return {
    courses: [...courses],
    changeEvents: [...localChangeEvents],
    spotlights: [...spotlights],
    subjects: [...subjects],
    universities: [...universities],
    source: "local-fixture",
  };
}

export function getCourseById(id: string) {
  return courses.find((course) => course.id === id);
}

export function getLessonById(course: Course, lessonId: string) {
  return course.syllabus.find((item) => item.id === lessonId);
}

export { getCourseCoverage, getCourseCoverageLabel } from "./course-coverage.ts";

export function getRelatedCourses(course: Course, limit = 4) {
  return courses
    .filter(
      (candidate) =>
        candidate.id !== course.id &&
        (candidate.subject === course.subject ||
          candidate.university === course.university),
    )
    .slice(0, limit);
}

function lesson(
  id: string,
  sourceLabel: string,
  title: string,
  kind: Lesson["kind"],
  playback: LessonPlayback,
): Lesson {
  return {
    id,
    sourceLabel,
    title,
    kind,
    duration: null,
    availability: "official-source",
    playback,
  };
}

function youtubeThumbnail(
  videoId: string,
  attribution: string,
): CourseThumbnail {
  return {
    kind: "youtube-original",
    url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    attribution,
    providerLabel: "YouTube",
    sourceId: videoId,
    width: 480,
    height: 360,
    fetchedAt: "2026-08-11T00:00:00Z",
    refreshDueAt: "2026-09-10T00:00:00Z",
  };
}

function youtube(
  videoId: string,
  sourceUrl: string,
  verifiedAt = "2026-08-07",
): LessonPlayback {
  return {
    kind: "youtube",
    videoId,
    sourceUrl,
    watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
    providerLabel: "YouTube",
    verifiedAt,
  };
}

function video(
  mediaUrl: string,
  sourceUrl: string,
  providerLabel: string,
  verifiedAt = "2026-08-07",
): LessonPlayback {
  return {
    kind: "video",
    mediaUrl,
    sourceUrl,
    providerLabel,
    verifiedAt,
  };
}
