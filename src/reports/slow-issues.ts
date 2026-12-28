import type { IssueEntry } from './shared.js'

/** Finding codes emitted by site.slow-causes, for site.finding-guide. */
export const issues: IssueEntry[] = [
  {
    code: 'main-image-lazy',
    meaning:
      'The largest image on the first screen has loading="lazy", so the browser waits before fetching it.',
    whyItMatters:
      'That image usually sets Largest Contentful Paint, the moment visitors see the main content.',
    verify:
      'Remove loading="lazy" from that one image, add fetchpriority="high" and test again.',
    falsePositives:
      'A different item can be largest on another screen size, so check mobile and desktop.',
  },
  {
    code: 'main-image-hidden',
    meaning:
      'The largest first-screen image is missing from the HTML and is found only after CSS or JavaScript runs.',
    whyItMatters:
      'The browser cannot start the download early, which delays the main content.',
    verify: 'Use a normal <img> in the HTML or preload the image.',
    falsePositives:
      'Rotating or personalised banners can show a different image on each load.',
  },
  {
    code: 'script-blocks-page',
    meaning:
      'Long tasks from this service kept the main thread busy after the page first appeared.',
    whyItMatters:
      'Taps, typing and scrolling wait while a script runs, which hurts Interaction to Next Paint.',
    verify:
      'Hold the script back with the block option and compare, then delay or remove it in the real setup.',
    falsePositives:
      'One simulated load. Work is credited to the script that started it, which can be a different one from the script that caused it.',
  },
  {
    code: 'tag-loaded-twice',
    meaning: 'The same tag was downloaded more than once in one page load.',
    whyItMatters:
      'The extra copy costs download and processing time, and can count a visit or conversion twice.',
    verify:
      'Trace each copy to its source, list the conversions each one reports, then keep one.',
    falsePositives:
      'Some setups split conversions between two copies on purpose. A second download does not prove double counting.',
  },
  {
    code: 'heavy-service',
    meaning:
      'One outside service makes up a large part of everything the page downloads.',
    whyItMatters:
      'It uses visitors’ mobile data and competes with the page’s own content on slow connections.',
    verify:
      'Look at its largest files and ask which of them are needed before a visitor uses it.',
    falsePositives:
      'A service can be large and still load late without holding up the page. Check its blocking time too.',
  },
  {
    code: 'video-downloaded-early',
    meaning: 'Video or audio was downloaded before any click or scroll.',
    whyItMatters: 'Media files are often the largest part of a mobile page.',
    verify:
      'Use a still image and set preload="none", or load the video when it comes into view.',
    falsePositives:
      'A short background video on the first screen can be intentional.',
  },
  {
    code: 'faster-without-scripts',
    meaning:
      'Holding back the chosen scripts made the page respond sooner in every run.',
    whyItMatters:
      'It shows the most you could gain from delaying or removing them.',
    verify:
      'Delay the scripts on a test page, repeat the comparison, and check that conversions still arrive.',
    falsePositives:
      'Blocking a tag manager also stops everything it loads, including things that are not trackers.',
  },
]
