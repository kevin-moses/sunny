const { expect, it } = require('@jest/globals');
const fs = require('fs');
const path = require('path');

const { APP_DESIGN } = require('../designs');
const { swiftModule } = require('../generate');

it('the app draws the eclipse with the settings and theme colours of the lab', () => {
  const generated = path.join(__dirname, '../../modules/sunny-sun/ios/Eclipse.generated.swift');
  expect(fs.readFileSync(generated, 'utf8')).toBe(swiftModule(APP_DESIGN));
});
