# GPS Tracker Platform

A web-based GPS tracking platform for monitoring SinoTrack GPS devices.

Live platform: https://tracker01.chindha.com/

## What It Does

The platform allows users to:

- View the current location of a GPS tracker
- Switch between multiple trackers
- View historical routes
- Replay tracker movements
- Display speed, date and time along a route
- Detect stops and calculate time spent at each stop
- View tracker connection status
- Create and manage geofences
- View tracker alerts

## How It Works

The SinoTrack GPS device sends location data to the Node.js server.

The server stores and processes the GPS records, then provides the information to the web dashboard through API endpoints.

The dashboard uses Google Maps to display:

- Current tracker location
- Historical routes
- Speed information
- Stop locations
- Geofences and alerts

## Languages and Technologies

- JavaScript
- Node.js
- Express.js
- HTML
- CSS
- Google Maps JavaScript API
- JSON

## How to Run

Install the dependencies:

```bash
npm install

Start the application:

node app.js

