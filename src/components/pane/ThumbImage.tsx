// The image of one item in the thumbnail view. Spec: docs/spec/listing.md「アイコンと縮小版の取得」

import { useLayoutEffect, useRef } from "react";
import { slots } from "../../model/pacing";
import { recent } from "../../model/recent";

/**
 * How many thumbnails are asked for at once, in all panes: the backend makes four at a time
 * (`icon_pool` in src-tauri/src/com.rs) in the order they come, and cannot be told to skip one.
 * So a list that is scrolled fast must not ask for everything that passes by.
 */
const AT_ONCE = 8;
/** An image that takes longer (a slow share) no longer holds the others back. */
const LIMIT_MS = 10_000;
/**
 * Images shown lately do not wait for a place: the WebView or the backend still has them. Fewer
 * than the backend keeps (THUMB_CACHE_BYTES in src-tauri/src/icons.rs), at the usual sizes.
 */
const REMEMBERED = 200;

const ask = slots(AT_ONCE, LIMIT_MS);
const shown = recent(REMEMBERED);

/** Shows the thumbnail at `url`, or the icon at `icon` when there is none. */
export function ThumbImage({ url, icon }: { url: string; icon: string }) {
  const ref = useRef<HTMLImageElement>(null);
  /** Ends the load that is under way. */
  const stop = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    const img = ref.current;
    if (!img) return;
    const load = (done: () => void) => {
      // A new address drops the load before it, whose events then never come.
      stop.current?.();
      const end = () => {
        img.removeEventListener("load", onLoad);
        img.removeEventListener("error", onError);
        stop.current = null;
        done();
      };
      const onLoad = () => {
        shown.note(url);
        img.classList.remove("fallback");
        end();
      };
      const onError = () => {
        // Before `end`: giving the place back can start the next load of this very image.
        img.removeEventListener("load", onLoad);
        if (img.isConnected) {
          img.classList.add("fallback");
          img.src = icon;
        }
        end();
      };
      stop.current = end;
      img.addEventListener("load", onLoad);
      img.addEventListener("error", onError);
      img.src = url;
    };
    if (shown.has(url)) {
      load(() => {});
      return;
    }
    // Taken back when the item leaves the screen (or its image changes) before its turn. Once
    // asked for, the image counts until it has arrived, on screen or not: the backend makes it.
    return ask(load);
  }, [url, icon]);

  return <img ref={ref} draggable={false} alt="" />;
}
