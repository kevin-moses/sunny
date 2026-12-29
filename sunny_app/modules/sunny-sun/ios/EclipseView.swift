import ExpoModulesCore
import MetalKit
import os

final class EclipseView: ExpoView, MTKViewDelegate {
    private static let log = os.Logger(subsystem: "com.kmsunny.sunny", category: "EclipseView")
    private static let sharpness: CGFloat = 0.75
    private static let framesPerSecond = 30

    var animated = false {
        didSet { updatePlayback() }
    }

    private let canvas = MTKView()
    private var renderer: EclipseRenderer?
    private var motion = EclipseMotion()
    private var keyboardOnScreen: CGRect?
    private var lastDraw = CACurrentMediaTime()

    private var isMoving: Bool { animated && window != nil && renderer != nil }

    required init(appContext: AppContext? = nil) {
        super.init(appContext: appContext)
        backgroundColor = .black
        isUserInteractionEnabled = false
        clipsToBounds = true
        configureCanvas()
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(keyboardWillChangeFrame),
            name: UIResponder.keyboardWillChangeFrameNotification,
            object: nil
        )
        Task { @MainActor [weak self] in await self?.loadRenderer() }
    }

    private func configureCanvas() {
        canvas.colorPixelFormat = EclipseRenderer.pixelFormat
        canvas.clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 1)
        canvas.backgroundColor = .black
        canvas.preferredFramesPerSecond = Self.framesPerSecond
        canvas.autoResizeDrawable = false
        canvas.isPaused = true
        canvas.enableSetNeedsDisplay = true
        canvas.delegate = self
        (canvas.layer as? CAMetalLayer)?.colorspace = CGColorSpace(name: CGColorSpace.sRGB)
        addSubview(canvas)
    }

    @MainActor
    private func loadRenderer() async {
        do {
            let loaded = try await EclipseRenderer.shared.value
            canvas.device = loaded.device
            renderer = loaded
            updatePlayback()
        } catch {
            Self.log.error("The eclipse cannot be drawn: \(error.localizedDescription, privacy: .public)")
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        canvas.frame = bounds
        let scale = traitCollection.displayScale * Self.sharpness
        canvas.drawableSize = CGSize(
            width: (bounds.width * scale).rounded(),
            height: (bounds.height * scale).rounded()
        )
        followKeyboard()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        updatePlayback()
    }

    private func updatePlayback() {
        lastDraw = CACurrentMediaTime()
        canvas.enableSetNeedsDisplay = !isMoving
        canvas.isPaused = !isMoving
        redrawIfStill()
    }

    private func redrawIfStill() {
        guard !isMoving else { return }
        motion.settle()
        canvas.setNeedsDisplay()
    }

    @objc
    private func keyboardWillChangeFrame(_ notification: Notification) {
        keyboardOnScreen =
            notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect
        followKeyboard()
    }

    private func followKeyboard() {
        motion.keyboardFraction = keyboardFraction()
        redrawIfStill()
    }

    private func keyboardFraction() -> Float {
        guard let window, let keyboardOnScreen, bounds.height > 0 else { return 0 }
        let keyboard = convert(keyboardOnScreen, from: window.screen.coordinateSpace)
        let isDocked = keyboard.height > 0 && keyboard.maxY >= bounds.maxY
        return isDocked ? Float(max(0, bounds.maxY - keyboard.minY) / bounds.height) : 0
    }

    func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

    func draw(in view: MTKView) {
        guard let renderer, view.drawableSize.width > 0, view.drawableSize.height > 0 else { return }
        let now = CACurrentMediaTime()
        if isMoving { motion.advance(by: Float(now - lastDraw)) }
        lastDraw = now
        let frame = motion.frame(
            width: Float(view.drawableSize.width),
            height: Float(view.drawableSize.height)
        )
        renderer.draw(frame, in: view)
    }
}
