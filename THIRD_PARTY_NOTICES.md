# Selected UI pattern adaptations

These are small, locally implemented adaptations, not installations of the
complete libraries or their paid templates. No new runtime dependency is added.

## Magic UI

- Source: `apps/www/registry/magicui/animated-subscribe-button.tsx`
- Revision: `3104579193fa2e2d3c659dcd9441bbd370a3296c`
- URL: https://github.com/magicuidesign/magicui/blob/3104579193fa2e2d3c659dcd9441bbd370a3296c/apps/www/registry/magicui/animated-subscribe-button.tsx
- Adaptation: `apps/web/src/components/ui/course-save-button.tsx` and its CSS.
- Retained idea: controlled action-state transition. Reworked for asynchronous
  saves, stable keyboard focus, failed requests and reduced-motion preferences.

MIT License

Copyright (c) Magic UI

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Motion Primitives

- Source: `components/core/animated-background.tsx`
- Revision: `120f64f6ca60348e251f929e9c81f11ccbe45eda`
- URL: https://github.com/ibelick/motion-primitives/blob/120f64f6ca60348e251f929e9c81f11ccbe45eda/components/core/animated-background.tsx
- Adaptation: `apps/web/src/components/ui/navigation-selection-indicator.tsx`.
- Retained idea: a shared decorative selection surface. Reworked with the Web
  Animations API, native navigation links and ARIA tabs, resize handling, interrupted motion
  and account/system reduced-motion preferences. Existing selection is the
  no-JavaScript fallback; no hover-driven selection is introduced.

MIT License

Copyright (c) 2024 ibelick

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
