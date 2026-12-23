import { render } from 'preact';
import './ui/styles.css';
import './ui/animals.css';
import { App } from './ui/App';
import { initTheme } from './ui/theme';

initTheme();

render(<App />, document.getElementById('app')!);
