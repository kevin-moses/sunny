import ExpoModulesCore

public final class SunnySunModule: Module {
    public func definition() -> ModuleDefinition {
        Name("SunnySun")

        View(EclipseView.self) {
            Prop("animated") { (view: EclipseView, animated: Bool) in
                view.animated = animated
            }
        }
    }
}
