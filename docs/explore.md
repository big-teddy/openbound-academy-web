[Openbound Academy](../README.md) / Product tour

# What would you like to study?

Explore this sample in your browser. The screenshots are from the Korean
interface, with an English guide below. The university links open the original
course pages. This is a walkthrough, not a live enrollment or publication list.

**To reproduce the screenshots**, use the [local sample](../README.md#try-the-web-app)
with only `OPENBOUND_LOCAL_CATALOG_PILOT=1` in a fresh shell. The separate
outline review example has all 35 Linear Algebra recordings. This tour
uses a smaller catalog to show how to spot a gap.

**[Philosophy](#start-with-lecture-one)** · **[Programming](#compare-two-courses)** · **[Environmental studies](#follow-a-different-subject)**

## Start with Lecture One

**Oxford · General Philosophy · Michaelmas 2018**

Compare [the university archive](https://podcasts.ox.ac.uk/index.php/series/general-philosophy-2018)
with the outline below. The archive lists the handouts and slides first,
then the recordings from 8 to 1. Openbound uses the lecture numbers for
the study order. **자료** (Materials) holds the two documents, so neither
is counted as a class.

![Openbound shows eight numbered lectures from Historical Introduction to God and Morality. A search field filters by name or number.](oxford-outline.png)

Oxford identifies this as a first-year series. That tells us who attended.
It does **not** tell us whether a prerequisite was required. Openbound
records those facts separately.

<details>
<summary>Follow along in the local app</summary>

From **홈** (Home), select **철학 개론** or search for **General Philosophy**.
Choose **강의 살펴보기** (View course), then **목차** (Outline).
Look up **7** to find the session on free will. Clear the search to see
all eight again. Switch to **자료** (Materials) to find the university links.

</details>

## Compare two courses

**MIT · Computer science and mathematics**

Say you’re new to programming and want a course you can follow all the way
through. [MIT describes 6.100L](https://ocw.mit.edu/courses/6-100l-introduction-to-cs-and-programming-using-python-fall-2022/)
as suitable for people with little or no programming experience. In this
sample, all **26 of 26** recordings are linked.

The other saved course, Linear Algebra, has **6 of 35** linked here. That
is a gap in this sample, not a claim that MIT only recorded six lectures.

![Two saved courses compared by coverage, prerequisites, language, captions and time. The sample shows 6 of 35 and 26 of 26 lectures linked.](course-comparison.png)

- **전편 연결** means the outline has a recording link for every lecture.
  Availability can change at the source.
- **일부 연결** means there are gaps. You can inspect them before committing.
- **없음** means none. **미확인** means the answer is not yet verified.

<details>
<summary>Try the comparison in the local app</summary>

Save **파이썬으로 배우는 컴퓨터과학 입문** and **선형대수학** from Home.
Open **내 학습** (My Learning) → **저장됨** (Saved) → **두 과정 비교**
(Compare). Choose **학습 시작** (Start learning) under the Python course
to open its first lecture. Playback starts when you press play.

</details>

## Follow a different subject

**Yale · Environmental Politics and Law · EVST 255**

[Open the original course](https://oyc.yale.edu/environmental-studies/evst-255)
or jump straight to [Yale’s first session](https://oyc.yale.edu/environmental-studies/evst-255/lecture-1).
In the sample, search for **EVST 255** or **환경정치와 법**. The course code,
translated title and [recording list](../apps/web/src/data/local-starter-content.ts)
refer to the same edition.

## Check our work

If a new video appears on a university channel, which course should change?
Sometimes the right answer is **none**. You can [run the offline catalog test](../README.md#run-a-catalog-test)
or [report a mismatch](../CONTRIBUTING.md) without a hosted account.

[Run the sample](../README.md#try-the-web-app) · [Read the code](../README.md#inside-the-catalog) · [Back to Openbound Academy](../README.md)
