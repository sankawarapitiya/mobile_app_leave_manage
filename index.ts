import { registerRootComponent } from 'expo';

// Register background TaskManager tasks at top-level module scope before mounting App
import './src/services/locationTrackingService';

import App from './App';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
