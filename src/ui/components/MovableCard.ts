import { BaseElement } from './BaseElement.ts'

/**
 * Keeps track of registered drag containers in order to only register its event listeners once.
 */
const registeredContainers = new Set<Element>()

/**
 * Keeps track of whether a {@link MovableCard}'s drag operation is currently in progress. This is used to only prevent the default action of `drop` events of the element itself and not those of other, unrelated elements.
 */
let isDragging = false

/**
 * Format key for {@link DataTransfer.getData} and {@link DataTransfer.setData} calls.
 */
const FORMAT_PREFIX = 'dragged-element-id:'

/**
 * Workaround 2 (Safari): Drag data stored in `dragover` events to work around an issue in Safari that makes it impossible to read `event.dataTransfer.types` during the `dragend` event.
 */
let lastDraggedElId: string | null = null

export class MovableCard extends BaseElement {
	#container: HTMLElement | undefined

	constructor () {
		super()

		this.addEventListener('dragstart', this.#handleDragStart)
		this.addEventListener('dragend', this.#handleDragEnd)
		this.addEventListener('drop', this.#handleDrop)
	}

	connectedCallback () {
		if (!this.isConnected) {
			return
		}

		const container = this.parentElement
		if (!container) {
			throw new Error(`<${this.tagName.toLowerCase()} id="${this.id}"> “parentElement” is not available.`)
		}
		this.#container = container

		if (!registeredContainers.has(this.#container)) {
			registeredContainers.add(this.#container)
			this.#container.addEventListener('dragenter', this.#handleDragOver)
			this.#container.addEventListener('dragover', this.#handleDragOver)
		}
	}

	disconnectedCallback () {
		if (this.#container) {
			registeredContainers.delete(this.#container)
			this.#container.removeEventListener('dragenter', this.#handleDragOver)
			this.#container.removeEventListener('dragover', this.#handleDragOver)
			this.#container = undefined
		}
	}

	/**
	 * Move the element to the beginning of the container.
	 */
	moveToStart = () => {
		if (
			this.#container?.firstElementChild instanceof BaseElement &&
			this.#container.firstElementChild !== this
		) {
			this.#move(this.#container.firstElementChild, 'beforebegin')
		}
	}

	/**
	 * Move the element to the end of the container.
	 */
	moveToEnd = () => {
		if (
			this.#container?.lastElementChild instanceof BaseElement &&
			this.#container.lastElementChild !== this
		) {
			this.#move(this.#container.lastElementChild, 'afterend')
		}
	}

	/**
	 * Swap the element's position within the container with its previous sibling.
	 */
	swapPrevious = () => {
		if (this.previousElementSibling instanceof BaseElement) {
			this.#move(this.previousElementSibling, 'beforebegin')
		}
	}

	/**
	 * Swap the element's position within the container with its next sibling.
	 */
	swapNext = () => {
		if (this.nextElementSibling instanceof BaseElement) {
			this.#move(this.nextElementSibling, 'afterend')
		}
	}

	/**
	 * Move the element to a new position within the container with respect to `referenceElement`.
	 */
	#move (referenceElement: BaseElement, where: InsertPosition) {
		referenceElement.insertAdjacentElement(where, this)
		this.focus()

		// Updates the “disabled” state of the “Move left”/“Move right” buttons.
		// Re-rendering only `referenceElement` and `this` is only sufficient when swapping adjacent elements. Otherwise, up to four elements must be re-rendered (e.g. when moving the last element to the start while there are at least four elements).
		for (const element of this.#container!.children) {
			if (element instanceof BaseElement) {
				element.queueRender()
			}
		}
	}

	/**
	 * Initialize a “move” drag operation on the element.
	 *
	 * 1. Set the “is-being-dragged” attribute on the dragged element in order to style it.
	 * 2. Allow the “move” effect and use the “move” drop effect for visual feedback.
	 * 3. Store the dragged element's ID in the drag data.
	 *
	 *    Workaround 1 (all browsers): Note, that the format key used in {@link DataTransfer.setData} includes the drag data itself to workaround browser security measures that prevent reading the drag data.
	 */
	#handleDragStart = (event: DragEvent) => {
		if (event.dataTransfer === null || !(event.target instanceof HTMLElement)) {
			return
		}

		isDragging = true
		this.setAttribute('is-being-dragged', '')
		event.dataTransfer.effectAllowed = 'move'
		event.dataTransfer.dropEffect = 'move'
		// Workaround 1 (all browsers): Store the drag'n'drop data in the format to get around browser security measures that prevent reading the data in event types other than `drop` (we need to be able to identify the dragged element in the `dragover` event as well).
		event.dataTransfer.setData(`${FORMAT_PREFIX}${this.id}`, this.id)
	}

	/**
	 * Finish a “move” drag operation on the element.
	 *
	 * 1. Remove the `is-being-dragged` attribute.
	 * 2. Shift the relevant elements around.
	 * 3. Reset the `--shift-by` CSS variable on all relevant elements (as the elements were now actually moved in the DOM rather than just having been `transform`-moved).
	 * 4. Trigger a re-render of the elements in order to update any re-arrange buttons' `disabled` IDL attributes.
	 */
	#handleDragEnd = (event: DragEvent) => {
		if (!this.#container) {
			return
		}

		this.removeAttribute('is-being-dragged')

		// Temporarily disable animations during rearranging of elements to avoid animation glitches. The elements are `transform`-moved to their future positions while dragging them around and since the `transform` property is subject to a `transition` animation, actually moving them around in the DOM would “double” the amount by which the element is moved. The `transform` movement is subsequently reset which would animate due to the animation leading to the animation glitch.
		callWithDisabledContainerAnimations(this.#container, (container) => {
			const { rearrange } = getShiftedElements(container, this, event.clientX)
			rearrange()
		})

		for (const element of this.#container.children) {
			if (element instanceof BaseElement) {
				element.style.setProperty('--shift-by', '0')
				element.queueRender()
			}
		}
		isDragging = false
	}

	/**
	 * Track `dragover` events on the drag container.
	 */
	#handleDragOver = (event: DragEvent) => {
		if (event.dataTransfer === null || !this.#container) {
			return
		}

		const draggedEl = getDragEventData(event.dataTransfer, this.#container)
		if (!draggedEl) {
			return
		}

		// **Allow** dropping off an element to occur
		event.preventDefault()
		event.dataTransfer.dropEffect = 'move'

		// Workaround 2 (Safari): Store the drag event data during the dragover event to work around an issue in Safari that makes it impossible to read `event.dataTransfer.types` during the `dragend` event.
		lastDraggedElId = draggedEl.id

		// Store the `--shift-by` CSS variable indicating by how much the element should be `transform`-moved to the left (with a negative value) or right (with a positive value).
		const { elements } = getShiftedElements(this.#container, draggedEl, event.clientX)
		for (const { element, shiftBy } of elements) {
			element.style.setProperty('--shift-by', String(shiftBy))
		}
	}

	#handleDrop = (event: DragEvent) => {
		if (isDragging) {
			// Prevent an element's default action when dropping (e.g. opening a link).
			event.preventDefault()
		}
	}
}

function getDragEventData (dataTransfer: DataTransfer, container: Element): HTMLElement | null {
	// Workaround 1 (all browsers): Read data from the format key instead of using `DataTransfer.getData`.
	// Workaround 2 (Safari): Fall back to reading the drag data from `lastDraggedElId`.
	const format = dataTransfer.types.find((format) => format.startsWith(FORMAT_PREFIX))
	const draggedElId = format ? format.substring(FORMAT_PREFIX.length) : lastDraggedElId
	lastDraggedElId = null

	if (draggedElId && container) {
		const draggedEl = Array.from(container.children).find((el) => el.id === draggedElId)
		if (draggedEl instanceof HTMLElement) {
			return draggedEl
		}
	}

	return null
}

function getShiftedElements (container: HTMLElement, draggedEl: HTMLElement, dragClientX: number): { elements: { element: HTMLElement, shiftBy: number }[], rearrange: () => void } {
	const children = Array.from(container.children) as HTMLElement[]
	const draggedElIndex = children.findIndex((el) => el === draggedEl)
	// Determining the insertion coordinate for the element …
	// The drop target X coordinate relative to the container.
	const dropTargetX = dragClientX - container.offsetLeft

	for (const [index, el] of children.entries()) {
		// The element's X coordinate relative to the container.
		const elStartX = el.offsetLeft - container.offsetLeft
		// The element's halfway point X coordinate relative the container.
		const halfwayPointX = elStartX + el.clientWidth / 2

		if (dropTargetX < halfwayPointX) {
			const rearrange = () => {
				el.insertAdjacentElement('beforebegin', draggedEl)
			}

			let shiftParameters: ShiftParameters
			if (draggedElIndex + 1 < index) {
				// Dragging the element to the right so some elements need to shift to the left.
				shiftParameters = { direction: -1, shiftStart: draggedElIndex + 1, shiftEnd: index }
			} else if (draggedElIndex > index) {
				// Dragging the element to the left so some elements need to shift to the right.
				shiftParameters = { direction: 1, shiftStart: index, shiftEnd: draggedElIndex }
			} else {
				// The element remains in place so no elements need to shift.
				shiftParameters = { direction: 0, shiftStart: -1, shiftEnd: -1 }
			}

			return {
				elements: children.map((element, index) => {
					return {
						element,
						shiftBy: getShiftBy(element, index, draggedEl, shiftParameters),
					}
				}),
				rearrange,
			}
		}
	}

	// Dragging the element to the end so the elements following it need to shift to the left.
	const shiftParameters: ShiftParameters = { direction: -1, shiftStart: draggedElIndex + 1, shiftEnd: children.length }
	return {
		elements: children.map((element, index) => {
			return {
				element,
				shiftBy: getShiftBy(element, index, draggedEl, shiftParameters),
			}
		}),
		rearrange: () => {
			container.insertAdjacentElement('beforeend', draggedEl)
		},
	}
}

interface ShiftParameters {
	direction: -1 | 0 | 1
	shiftStart: number
	shiftEnd: number
}

/**
 * @returns the amount by which `element` should be `transform`-moved.
 */
function getShiftBy (
	element: HTMLElement,
	index: number,
	draggedEl: HTMLElement,
	{ direction, shiftStart, shiftEnd }: ShiftParameters,
): number {
	if (element === draggedEl) {
		// Invert the shift direction for the dragged element as it shifts the opposite way.
		return (-1 * direction) * (shiftEnd - shiftStart)
	}

	if (shiftStart <= index && index < shiftEnd) {
		return direction
	}

	return 0
}

/**
 * Call `callback` while `container` has the `disable-animations` attribute for _one_ animation frame.
 *
 * @param container
 * @param callback
 */
function callWithDisabledContainerAnimations (container: HTMLElement, callback: (container: HTMLElement) => void) {
	container.setAttribute('disable-animations', '')
	callback(container)
	window.requestAnimationFrame(() => {
		container.removeAttribute('disable-animations')
	})
}
