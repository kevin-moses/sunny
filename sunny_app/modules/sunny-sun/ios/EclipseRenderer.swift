import MetalKit

final class EclipseRenderer {
    enum SetupError: Error {
        case noMetalDevice
    }

    static let shared = Task.detached(priority: .userInitiated) { try EclipseRenderer() }

    static let pixelFormat = MTLPixelFormat.bgra8Unorm

    let device: MTLDevice
    private let queue: MTLCommandQueue
    private let pipeline: MTLRenderPipelineState
    private var params = EclipseParams()

    private init() throws {
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue()
        else { throw SetupError.noMetalDevice }
        let library = try device.makeLibrary(source: eclipseShaderSource, options: nil)
        let descriptor = MTLRenderPipelineDescriptor()
        descriptor.vertexFunction = library.makeFunction(name: "sunVertex")
        descriptor.fragmentFunction = library.makeFunction(name: "sunEclipseFragment")
        descriptor.colorAttachments[0].pixelFormat = Self.pixelFormat
        self.device = device
        self.queue = queue
        pipeline = try device.makeRenderPipelineState(descriptor: descriptor)
    }

    func draw(_ sunFrame: SunFrame, in view: MTKView) {
        guard let pass = view.currentRenderPassDescriptor,
            let drawable = view.currentDrawable,
            let commands = queue.makeCommandBuffer(),
            let encoder = commands.makeRenderCommandEncoder(descriptor: pass)
        else { return }
        var frame = sunFrame
        encoder.setRenderPipelineState(pipeline)
        encoder.setFragmentBytes(&frame, length: MemoryLayout<SunFrame>.stride, index: 0)
        encoder.setFragmentBytes(&params, length: MemoryLayout<EclipseParams>.stride, index: 1)
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        encoder.endEncoding()
        commands.present(drawable)
        commands.commit()
    }
}
