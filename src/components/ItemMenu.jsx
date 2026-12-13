// ≡ (Menu) on a poster or channel: what you can do with it — play, favourite,
// details. (While watching, ≡ opens the player's own menu: audio, subtitles,
// favourite — src/osd/OsdApp.jsx.)
import { Modal } from './Modal.jsx';
import { Focusable } from './Focusable.jsx';
import { useStore, setState, toggleFavorite, isFavorite, watchNow, play, openItem } from '../lib/store.js';
import { openGuideFix } from './GuideFix.jsx';

export const openItemMenu = (item) => item && setState({ itemMenu: item });

export function ItemMenu() {
  const item = useStore((s) => s.itemMenu);
  const favs = useStore((s) => s.favoritesAll);
  if (!item) return null;
  const close = () => setState({ itemMenu: null });
  const run = (fn) => () => {
    close();
    fn();
  };
  const live = item.kind === 'live';
  const fav = isFavorite(favs || {}, item);
  return (
    <Modal onClose={close} className="item-menu" priority={160}>
      <h2 className="item-menu-title">{item.name}</h2>
      <div className="item-menu-list">
        <Focusable className="btn btn-primary" autoFocus onSelect={run(() => (live ? play([item]) : watchNow(item)))}>
          {live ? 'Watch' : 'Play'}
        </Focusable>
        <Focusable className="btn" onSelect={run(() => toggleFavorite(item))}>
          {fav ? '★ Remove from Favourites' : '☆ Add to Favourites'}
        </Focusable>
        {!live && (
          <Focusable className="btn" onSelect={run(() => openItem(item))}>
            Details
          </Focusable>
        )}
        {live && (
          <Focusable className="btn" onSelect={run(() => openGuideFix(item))}>
            Fix TV guide for this channel
          </Focusable>
        )}
      </div>
      <p className="muted item-menu-hint">Audio and subtitles: press ≡ while watching</p>
    </Modal>
  );
}
