export const SPEED_PRESETS = {
	standard: {
		name: 'Standard',
		steps: [-32, -16, -8, -4, -2, -1, -0.66, -0.33, 0, 0.33, 0.66, 1, 2, 4, 8, 16, 32],
	},
	fine: {
		name: 'Fine',
		steps: [
			-32, -16, -8, -4, -2, -1, -0.75, -0.66, -0.5, -0.33, -0.25, -0.1, -0.05, 0, 0.05, 0.1, 0.25, 0.33, 0.5, 0.66,
			0.75, 1, 2, 4, 8, 16, 32,
		],
	},
}

async function postClipToPlaylistItem(action, playlistId) {
	const clipRef = await this.parseVariablesInString(action.options.clip)
	const speedStr = (await this.parseVariablesInString(action.options.speed)).trim()
	const speed = speedStr === '' ? NaN : Number(speedStr)

	if (!clipRef) {
		this.log('warn', 'Add Clip to Playlist: no clip reference provided')
		return
	}
	if (!Number.isFinite(speed)) {
		this.log('warn', `Add Clip to Playlist: invalid playback speed "${speedStr}"`)
		return
	}
	if (Math.abs(speed) > 32) {
		this.log('warn', `Add Clip to Playlist: playback speed ${speed}x is out of range (-32 to 32)`)
		return
	}

	const clip = await this.fetchCommand(`clips/${encodeURIComponent(clipRef)}`)
	if (!clip?.unique_id) {
		this.log('warn', `Add Clip to Playlist: could not resolve clip "${clipRef}"`)
		return
	}

	const params = {
		browser_item_unique_id: clip.unique_id,
		input_unique_id: action.options.camera,
	}

	// The playlists/{n}/items API takes playback_rate as a percentage integer,
	// but only accepts forward (positive) values below 100 (0 to 0.99x) -
	// forward 1x and faster are rejected outright and must be achieved by
	// omitting the field, which defaults to forward 1x. Reverse (negative)
	// values are accepted at any magnitude. Verified live against M|Replay 2.3.10b4.
	if (speed !== 1) {
		const rate = Math.round(speed * 100)
		if (rate >= 100) {
			this.log(
				'warn',
				`Add Clip to Playlist: playback speed ${speed}x is not supported (forward speeds 1x and above other than exactly 1x cannot be set on a playlist item)`,
			)
			return
		}
		params.playback_rate = rate
	}

	this.sendCommand(`playlists/${encodeURIComponent(playlistId)}/items`, 'POST', params)
}

function findNearestStepIndex(steps, rate) {
	let nearest = 0
	let minDiff = Math.abs(steps[0] - rate)
	for (let i = 1; i < steps.length; i++) {
		const diff = Math.abs(steps[i] - rate)
		if (diff < minDiff) {
			minDiff = diff
			nearest = i
		}
	}
	return nearest
}

export function getActions() {
	let actions = {}

	// Sort lists and set defaults
	if (this.inputList[0]) {
		this.inputList.sort((a, b) =>
			a.label.localeCompare(b.label, undefined, {
				numeric: true,
			}),
		)
		this.inputListDefault = this.inputList[0].id
	} else {
		this.inputListDefault = ''
	}

	if (this.outputList[0]) {
		this.outputList.sort((a, b) =>
			a.label.localeCompare(b.label, undefined, {
				numeric: true,
			}),
		)
		this.outputListDefault = this.outputList[0].id
	} else {
		this.outputListDefault = ''
	}

	if (this.playlistList[0]) {
		this.playlistList.sort((a, b) =>
			a.label.localeCompare(b.label, undefined, {
				numeric: true,
			}),
		)
		this.playlistListDefault = this.playlistList[0].id
	} else {
		this.playlistListDefault = ''
	}

	let cmd
	let type
	let params

	// Output Selection
	actions['selectOutput'] = {
		name: 'Select Output',
		options: [
			{
				type: 'dropdown',
				label: 'Output',
				id: 'output',
				default: this.outputListDefault,
				choices: this.outputList,
				required: true,
			},
		],
		callback: (action) => {
			if (action.options.output !== null) {
				cmd = `outputs/${action.options.output}`
				type = 'PUT'
				params = {
					selected: true,
				}

				this.sendCommand(cmd, type, params)

				// Immediately refresh outputs for instant feedback
				setTimeout(() => {
					this.sendCommand('outputs', 'GET')
				}, 100)
			}
		},
	}

	// Assign Input to Output
	actions['assignInputToOutput'] = {
		name: 'Assign Input to Output',
		options: [
			{
				type: 'dropdown',
				label: 'Output',
				id: 'output',
				default: this.outputListDefault,
				choices: this.outputList,
				required: true,
			},
			{
				type: 'dropdown',
				label: 'Input',
				id: 'input',
				default: this.inputListDefault,
				choices: this.inputList,
				required: true,
			},
		],
		callback: (action) => {
			if (action.options.output !== null && action.options.input !== null) {
				cmd = `outputs/${action.options.output}`
				type = 'PUT'
				params = {
					input_unique_id: action.options.input,
				}

				this.sendCommand(cmd, type, params)
			}
		},
	}

	// Create Marker
	actions['createMarker'] = {
		name: 'Create Marker',
		options: [
			{
				type: 'textinput',
				useVariables: true,
				label: 'Marker Name',
				id: 'markerName',
				default: 'New Marker',
				required: true,
			},
			{
				type: 'dropdown',
				label: 'Reference',
				id: 'reference',
				default: 'live',
				choices: [
					{ id: 'live', label: 'Live' },
					{ id: 'playhead', label: 'Playhead' },
					{ id: 'absolute', label: 'Absolute' },
				],
				required: true,
			},
			{
				type: 'textinput',
				label: 'Time/Offset (timecode or seconds)',
				id: 'time',
				default: '0',
				isVisible: (options) => options.reference !== undefined,
			},
			{
				type: 'dropdown',
				label: 'Input',
				id: 'input',
				default: this.inputListDefault,
				choices: this.inputList,
			},
		],
		callback: async (action) => {
			const markerName = await this.parseVariablesInString(action.options.markerName)
			cmd = `markers`
			type = 'POST'
			params = {
				name: markerName.length ? markerName : 'New Marker',
				reference: action.options.reference,
			}

			// Add time or offset based on reference type
			if (action.options.reference === 'absolute') {
				params.time = action.options.time || '0'
			} else {
				params.offset = action.options.time || '0'
			}

			if (action.options.input) {
				params.input_unique_id = action.options.input
			}

			this.sendCommand(cmd, type, params)
		},
	}

	// Create Clip
	actions['createClip'] = {
		name: 'Create Clip',
		options: [
			{
				type: 'textinput',
				useVariables: true,
				label: 'Clip Name',
				id: 'clipName',
				default: 'New Clip',
				required: true,
			},
			{
				type: 'dropdown',
				label: 'Clip Mode',
				id: 'clipMode',
				default: 'in_duration',
				choices: [
					{ id: 'in_duration', label: 'In Point + Duration' },
					{ id: 'in_out', label: 'In Point + Out Point' },
					{ id: 'out_duration', label: 'Out Point + Duration' },
				],
				required: true,
			},
			{
				type: 'dropdown',
				label: 'In Point Reference',
				id: 'referenceInPoint',
				default: 'live',
				choices: [
					{ id: 'live', label: 'Live' },
					{ id: 'playhead', label: 'Playhead' },
					{ id: 'absolute', label: 'Absolute' },
					{ id: 'in_point', label: 'In Point' },
					{ id: 'out_point', label: 'Out Point' },
				],
				isVisible: (options) => options.clipMode === 'in_duration' || options.clipMode === 'in_out',
			},
			{
				type: 'textinput',
				label: 'In Point (timecode or seconds)',
				id: 'inPoint',
				default: '0',
				isVisible: (options) => options.clipMode === 'in_duration' || options.clipMode === 'in_out',
			},
			{
				type: 'dropdown',
				label: 'Out Point Reference',
				id: 'referenceOutPoint',
				default: 'live',
				choices: [
					{ id: 'live', label: 'Live' },
					{ id: 'playhead', label: 'Playhead' },
					{ id: 'absolute', label: 'Absolute' },
					{ id: 'in_point', label: 'In Point' },
					{ id: 'out_point', label: 'Out Point' },
				],
				isVisible: (options) => options.clipMode === 'in_out' || options.clipMode === 'out_duration',
			},
			{
				type: 'textinput',
				label: 'Out Point (timecode or seconds)',
				id: 'outPoint',
				default: '0',
				isVisible: (options) => options.clipMode === 'in_out' || options.clipMode === 'out_duration',
			},
			{
				type: 'textinput',
				label: 'Duration (timecode or seconds)',
				id: 'duration',
				default: '10',
				isVisible: (options) => options.clipMode === 'in_duration' || options.clipMode === 'out_duration',
			},
			{
				type: 'checkbox',
				label: 'Unique Name',
				id: 'uniqueName',
				default: false,
			},
			{
				type: 'dropdown',
				label: 'Input',
				id: 'input',
				default: this.inputListDefault,
				choices: this.inputList,
			},
		],
		callback: async (action) => {
			const clipName = await this.parseVariablesInString(action.options.clipName)
			cmd = `clips`
			type = 'POST'
			params = {
				name: clipName.length ? clipName : 'New Clip',
				unique_name: action.options.uniqueName,
			}

			// Add parameters based on clip mode
			if (action.options.clipMode === 'in_duration' || action.options.clipMode === 'in_out') {
				params.reference_in_point = action.options.referenceInPoint
				params.in_point = action.options.inPoint || '0'
			}

			if (action.options.clipMode === 'in_out' || action.options.clipMode === 'out_duration') {
				params.reference_out_point = action.options.referenceOutPoint
				params.out_point = action.options.outPoint || '0'
			}

			if (action.options.clipMode === 'in_duration' || action.options.clipMode === 'out_duration') {
				params.duration = action.options.duration || '10'
			}

			if (action.options.input) {
				params.input_unique_id = action.options.input
			}

			this.sendCommand(cmd, type, params)
		},
	}

	// Playback Rate
	actions['setPlaybackRate'] = {
		name: 'Set Playback Rate',
		options: [
			{
				type: 'number',
				label: 'Playback Rate',
				id: 'rate',
				default: 1,
				min: -32,
				max: 32,
				step: 0.01,
				range: true,
				tooltip:
					'Range: -32 to 32. Use decimals for speeds between -1 and 1 (e.g., 0.33, 0.5). 0 = stop, 1 = normal, -1 = reverse',
				required: true,
			},
		],
		callback: (action) => {
			let rate = action.options.rate
			// Clamp rate between -32 and 32
			if (rate < -32) rate = -32
			if (rate > 32) rate = 32

			this.status.playback_rate = rate
			this.updateSourceVariables()
			cmd = `set_playback_rate?rate=${rate}`
			type = 'GET'
			this.sendCommand(cmd, type)
		},
	}

	// Go to Position
	actions['setPosition'] = {
		name: 'Go to Position',
		options: [
			{
				type: 'dropdown',
				label: 'Reference',
				id: 'reference',
				default: 'live',
				choices: [
					{ id: 'live', label: 'Live' },
					{ id: 'playhead', label: 'Playhead' },
					{ id: 'absolute', label: 'Absolute' },
					{ id: 'in_point', label: 'In Point' },
					{ id: 'out_point', label: 'Out Point' },
				],
				required: true,
			},
			{
				type: 'textinput',
				label: 'Position (timecode or seconds)',
				id: 'position',
				default: '0',
				tooltip: 'Use positive/negative numbers for offset, or timecode (e.g., 01:00:00:00)',
				required: true,
			},
		],
		callback: (action) => {
			// Encode timecode colons as %3A for URL
			let position = action.options.position.replace(/:/g, '%3A')
			cmd = `set_position?position=${position}&reference=${action.options.reference}`
			type = 'GET'
			this.sendCommand(cmd, type)
		},
	}

	// Playlist Controls
	actions['playlistPlay'] = {
		name: 'Playlist - Play',
		options: [
			{
				type: 'dropdown',
				label: 'Playlist (or type an index, -1 for current, or a variable)',
				id: 'playlist',
				default: this.playlistListDefault,
				choices: this.playlistList,
				allowCustom: true,
				required: true,
			},
		],
		callback: async (action) => {
			const playlistRef = await this.parseVariablesInString(action.options.playlist)
			cmd = `playlists/${encodeURIComponent(playlistRef)}/play`
			type = 'GET'
			this.sendCommand(cmd, type)
		},
	}

	actions['playlistPause'] = {
		name: 'Playlist - Pause',
		options: [
			{
				type: 'dropdown',
				label: 'Playlist (or type an index, -1 for current, or a variable)',
				id: 'playlist',
				default: this.playlistListDefault,
				choices: this.playlistList,
				allowCustom: true,
				required: true,
			},
		],
		callback: async (action) => {
			const playlistRef = await this.parseVariablesInString(action.options.playlist)
			cmd = `playlists/${encodeURIComponent(playlistRef)}/pause`
			type = 'GET'
			this.sendCommand(cmd, type)
		},
	}

	actions['playlistStop'] = {
		name: 'Playlist - Stop',
		options: [
			{
				type: 'dropdown',
				label: 'Playlist (or type an index, -1 for current, or a variable)',
				id: 'playlist',
				default: this.playlistListDefault,
				choices: this.playlistList,
				allowCustom: true,
				required: true,
			},
		],
		callback: async (action) => {
			const playlistRef = await this.parseVariablesInString(action.options.playlist)
			cmd = `playlists/${encodeURIComponent(playlistRef)}/stop`
			type = 'GET'
			this.sendCommand(cmd, type)
		},
	}

	actions['playlistSkipPrevious'] = {
		name: 'Playlist - Skip Previous',
		options: [
			{
				type: 'dropdown',
				label: 'Playlist (or type an index, -1 for current, or a variable)',
				id: 'playlist',
				default: this.playlistListDefault,
				choices: this.playlistList,
				allowCustom: true,
				required: true,
			},
		],
		callback: async (action) => {
			const playlistRef = await this.parseVariablesInString(action.options.playlist)
			cmd = `playlists/${encodeURIComponent(playlistRef)}/skip_previous`
			type = 'GET'
			this.sendCommand(cmd, type)
		},
	}

	actions['playlistSkipNext'] = {
		name: 'Playlist - Skip Next',
		options: [
			{
				type: 'dropdown',
				label: 'Playlist (or type an index, -1 for current, or a variable)',
				id: 'playlist',
				default: this.playlistListDefault,
				choices: this.playlistList,
				allowCustom: true,
				required: true,
			},
		],
		callback: async (action) => {
			const playlistRef = await this.parseVariablesInString(action.options.playlist)
			cmd = `playlists/${encodeURIComponent(playlistRef)}/skip_next`
			type = 'GET'
			this.sendCommand(cmd, type)
		},
	}

	actions['playlistPlayItem'] = {
		name: 'Playlist - Play Specific Clip',
		options: [
			{
				type: 'dropdown',
				label: 'Playlist (or type an index, -1 for current, or a variable)',
				id: 'playlist',
				default: this.playlistListDefault,
				choices: this.playlistList,
				allowCustom: true,
				required: true,
			},
			{
				type: 'textinput',
				useVariables: true,
				label: 'Clip Index/ID/Name',
				id: 'item',
				default: '0',
				required: true,
			},
		],
		callback: async (action) => {
			const playlistRef = await this.parseVariablesInString(action.options.playlist)
			const itemRef = await this.parseVariablesInString(action.options.item)
			cmd = `playlists/${encodeURIComponent(playlistRef)}/items/${encodeURIComponent(itemRef)}/play`
			type = 'GET'
			this.sendCommand(cmd, type)
		},
	}

	actions['playlistPauseItem'] = {
		name: 'Playlist - Pause Specific Clip',
		options: [
			{
				type: 'dropdown',
				label: 'Playlist (or type an index, -1 for current, or a variable)',
				id: 'playlist',
				default: this.playlistListDefault,
				choices: this.playlistList,
				allowCustom: true,
				required: true,
			},
			{
				type: 'textinput',
				useVariables: true,
				label: 'Clip Index/ID/Name',
				id: 'item',
				default: '0',
				required: true,
			},
		],
		callback: async (action) => {
			const playlistRef = await this.parseVariablesInString(action.options.playlist)
			const itemRef = await this.parseVariablesInString(action.options.item)
			cmd = `playlists/${encodeURIComponent(playlistRef)}/items/${encodeURIComponent(itemRef)}/pause`
			type = 'GET'
			this.sendCommand(cmd, type)
		},
	}

	// Add Clip to Playlist
	actions['addClipToPlaylist'] = {
		name: 'Add Clip to Playlist',
		options: [
			{
				type: 'dropdown',
				label: 'Playlist (or type an index, -1 for current, or a variable)',
				id: 'playlist',
				default: this.playlistListDefault,
				choices: this.playlistList,
				allowCustom: true,
				required: true,
			},
			{
				type: 'textinput',
				useVariables: true,
				label: 'Clip (index, name, or unique ID; -1 = most recent)',
				id: 'clip',
				default: '-1',
				required: true,
			},
			{
				type: 'dropdown',
				label: 'Camera',
				id: 'camera',
				default: this.inputListDefault,
				choices: this.inputList,
				required: true,
			},
			{
				type: 'textinput',
				useVariables: true,
				label: 'Playback Speed (1 = normal)',
				id: 'speed',
				default: '1',
				required: true,
			},
		],
		callback: async (action) => {
			const playlistRef = await this.parseVariablesInString(action.options.playlist)
			await postClipToPlaylistItem.call(this, action, playlistRef)
		},
	}

	// Add Clip to Current Playlist
	actions['addClipToCurrentPlaylist'] = {
		name: 'Add Clip to Current Playlist',
		options: [
			{
				type: 'textinput',
				useVariables: true,
				label: 'Clip (index, name, or unique ID; -1 = most recent)',
				id: 'clip',
				default: '-1',
				required: true,
			},
			{
				type: 'dropdown',
				label: 'Camera',
				id: 'camera',
				default: this.inputListDefault,
				choices: this.inputList,
				required: true,
			},
			{
				type: 'textinput',
				useVariables: true,
				label: 'Playback Speed (1 = normal)',
				id: 'speed',
				default: '1',
				required: true,
			},
		],
		callback: async (action) => {
			await postClipToPlaylistItem.call(this, action, '-1')
		},
	}

	// Playback Speed Dial - Increase
	actions['speedIncrease'] = {
		name: 'Playback Speed - Increase',
		options: [],
		callback: () => {
			const preset = SPEED_PRESETS[this.currentPreset]
			if (!preset) return

			const currentRate = this.status?.playback_rate ?? 0
			let idx = findNearestStepIndex(preset.steps, currentRate)
			if (idx < preset.steps.length - 1) idx++

			const rate = preset.steps[idx]
			this.status.playback_rate = rate
			this.updateSourceVariables()
			cmd = `set_playback_rate?rate=${rate}`
			type = 'GET'
			this.sendCommand(cmd, type)
		},
	}

	// Playback Speed Dial - Decrease
	actions['speedDecrease'] = {
		name: 'Playback Speed - Decrease',
		options: [],
		callback: () => {
			const preset = SPEED_PRESETS[this.currentPreset]
			if (!preset) return

			const currentRate = this.status?.playback_rate ?? 0
			let idx = findNearestStepIndex(preset.steps, currentRate)
			if (idx > 0) idx--

			const rate = preset.steps[idx]
			this.status.playback_rate = rate
			this.updateSourceVariables()
			cmd = `set_playback_rate?rate=${rate}`
			type = 'GET'
			this.sendCommand(cmd, type)
		},
	}

	// Playback Speed Dial - Reset to 1x
	actions['speedReset'] = {
		name: 'Playback Speed - Reset to 1x',
		options: [],
		callback: () => {
			const preset = SPEED_PRESETS[this.currentPreset]
			if (!preset) return

			let idx = preset.steps.indexOf(1)
			if (idx === -1) idx = preset.steps.indexOf(0)
			if (idx === -1) idx = 0

			const rate = preset.steps[idx]
			this.status.playback_rate = rate
			this.updateSourceVariables()
			cmd = `set_playback_rate?rate=${rate}`
			type = 'GET'
			this.sendCommand(cmd, type)
		},
	}

	// Playback Speed Dial - Set Preset
	actions['speedSetPreset'] = {
		name: 'Playback Speed - Set Preset',
		options: [
			{
				type: 'dropdown',
				label: 'Speed Preset',
				id: 'preset',
				default: 'standard',
				choices: Object.entries(SPEED_PRESETS).map(([id, p]) => ({ id, label: p.name })),
				required: true,
			},
		],
		callback: (action) => {
			const presetKey = action.options.preset
			if (!SPEED_PRESETS[presetKey]) return

			this.currentPreset = presetKey
			this.updateSpeedVariables()
		},
	}

	return actions
}
