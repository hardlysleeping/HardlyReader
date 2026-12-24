/**
 * Direct video detection: what counts as a playable clip and what does not.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/video.mjs
 */
import { VIDEO_MAX_ITEMS, videoOf, videoSourcesIn } from "../../src/lib/video.ts";

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`  ok   ${name}`);
}
const eq = (actual, expected, what) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${what}: got ${JSON.stringify(actual)}, wanted ${JSON.stringify(expected)}`);
  }
};

check("a video enclosure is a clip, with the image enclosure as poster", () => {
  const clip = videoOf({
    alternate: [{ href: "https://example.test/post" }],
    enclosure: [
      { href: "https://example.test/poster.jpg", type: "image/jpeg" },
      { href: "https://example.test/clip.mp4", type: "video/mp4" },
    ],
  });
  eq(
    clip,
    { url: "https://example.test/clip.mp4", type: "video/mp4", poster: "https://example.test/poster.jpg" },
    "clip",
  );
});

check("Media RSS video with a thumbnail", () => {
  const clip = videoOf({
    media: {
      thumbnail: [{ url: "https://cdn.test/thumb.jpg" }],
      content: [{ url: "https://cdn.test/stream.webm", type: "video/webm" }],
    },
  });
  eq(
    clip,
    { url: "https://cdn.test/stream.webm", type: "video/webm", poster: "https://cdn.test/thumb.jpg" },
    "clip",
  );
});

check("a videoless extension is detected without a type", () => {
  const clip = videoOf({
    enclosure: [{ href: "https://cdn.test/movie.mov?token=1" }],
  });
  eq(clip?.url, "https://cdn.test/movie.mov?token=1", "url");
});

check("a relative <video src> and poster resolve against the post link", () => {
  const clip = videoOf({
    alternate: [{ href: "https://example.test/posts/one" }],
    content: {
      content:
        '<p>Watch</p><video src="../media/one.mp4" poster="/img/one.jpg" autoplay></video>',
    },
  });
  eq(clip, { url: "https://example.test/media/one.mp4", poster: "https://example.test/img/one.jpg" }, "clip");
});

check("<source> inside <video> supplies the URL and type", () => {
  const clip = videoOf({
    content: {
      content:
        '<video controls><source src="https://cdn.test/one.webm" type="video/webm"></video>',
    },
  });
  eq(clip, { url: "https://cdn.test/one.webm", type: "video/webm" }, "clip");
});

check("an image-only post has no clip", () => {
  eq(
    videoOf({
      enclosure: [{ href: "https://example.test/photo.jpg", type: "image/jpeg" }],
      content: { content: '<p><img src="https://example.test/photo.jpg"></p>' },
    }),
    null,
    "no clip",
  );
});

check("embeds and unsafe schemes are never clips", () => {
  eq(
    videoOf({
      content: {
        content:
          '<iframe src="https://www.youtube.com/embed/abc"></iframe><a href="https://youtu.be/abc">video</a>' +
          '<video src="javascript:alert(1)"></video><video src="data:video/mp4;base64,AAAA"></video>' +
          '<video src="ftp://example.test/one.mp4"></video>',
      },
    }),
    null,
    "no clip",
  );
});

check("videoSourcesIn returns only the body's direct clips", () => {
  const clips = videoSourcesIn(
    '<iframe src="https://player.test/x"></iframe><video src="media/a.mp4"></video>' +
      '<video><source src="https://cdn.test/b.webm" type="video/webm"></video>',
    "https://example.test/posts/one",
  );
  eq(
    clips.map((clip) => clip.url),
    ["https://example.test/posts/media/a.mp4", "https://cdn.test/b.webm"],
    "urls",
  );
});

check("audio enclosures are not clips, even with a video-looking extension", () => {
  eq(
    videoOf({
      enclosure: [
        { href: "https://x.test/ep.ogg", type: "audio/ogg" },
        { href: "https://x.test/ep.mp4", type: "audio/mp4" },
      ],
    }),
    null,
    "no clip",
  );
  eq(
    videoOf({
      media: { content: [{ url: "https://x.test/ep.mp4", type: "audio/mp4" }] },
    }),
    null,
    "no Media RSS clip",
  );
});

check("attribute names inside other names or values are not src/poster", () => {
  eq(
    videoOf({ content: { content: '<video data-src="https://cdn.test/lazy.mp4"></video>' } }),
    null,
    "data-src ignored",
  );
  eq(
    videoOf({
      content: {
        content:
          '<video poster="https://proxy.test/img?src=x.jpg" src="https://cdn.test/clip.mp4"></video>',
      },
    }),
    { url: "https://cdn.test/clip.mp4", poster: "https://proxy.test/img?src=x.jpg" },
    "embedded src= does not steal the real src",
  );
});

check("a self-closing <video> does not claim a later stray <source>", () => {
  const clips = videoSourcesIn(
    '<video poster="https://cdn.test/p.jpg" src="https://cdn.test/a.mp4" />' +
      '<source src="https://cdn.test/b.mp4">',
  );
  eq(clips, [{ url: "https://cdn.test/a.mp4", poster: "https://cdn.test/p.jpg" }], "clips");
});

check("the recent-window cap is 500", () => {
  eq(VIDEO_MAX_ITEMS, 500, "cap");
});

console.log(`\n${passed} checks passed`);
