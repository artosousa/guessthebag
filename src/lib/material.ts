// Import only the components the site uses. Each import registers a
// custom element (for example <md-filled-button>) as a side effect.
import '@material/web/button/filled-button.js';
import '@material/web/button/filled-tonal-button.js';
import '@material/web/button/outlined-button.js';
import '@material/web/button/text-button.js';
import '@material/web/iconbutton/icon-button.js';
import '@material/web/icon/icon.js';
import '@material/web/textfield/outlined-text-field.js';
import '@material/web/checkbox/checkbox.js';
import '@material/web/dialog/dialog.js';
import '@material/web/divider/divider.js';
import '@material/web/elevation/elevation.js';
import '@material/web/focus/md-focus-ring.js';
import '@material/web/ripple/ripple.js';
import '@material/web/progress/circular-progress.js';
import '@material/web/progress/linear-progress.js';

// Typescale classes such as .md-typescale-display-small.
import { styles as typescaleStyles } from '@material/web/typography/md-typescale-styles.js';

if (typescaleStyles.styleSheet) {
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, typescaleStyles.styleSheet];
}